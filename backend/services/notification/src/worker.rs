use std::time::Duration;

use hrms_database::{Db, TenantPools};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::dispatch;
use crate::email::EmailTransport;
use crate::sms::SmsTransport;

#[derive(Debug, Clone, FromRow)]
struct OutboxRow {
    id: Uuid,
    tenant_id: Uuid,
    event_type: String,
    payload: Value,
    attempts: i32,
}

const MAX_ATTEMPTS: i32 = 5;

fn backoff_seconds(attempts: i32) -> i64 {
    // 5s, 10s, 20s, 40s, 60s (capped)
    let shift = attempts.clamp(1, 5) as u32;
    (5_i64 * 2_i64.saturating_pow(shift - 1)).min(60)
}

/// Email work collected while the in-app rows are written. It is sent only
/// after the transaction commits, so a provider failure can never roll back a
/// notification or fail the outbox event.
struct PendingEmail {
    to: String,
    subject: String,
    body: String,
}

/// SMS work collected alongside [`PendingEmail`], with the same post-commit
/// best-effort semantics.
struct PendingSms {
    to: String,
    message: String,
}

/// Consumes pending outbox events exactly like a broker consumer would:
/// at-least-once delivery, idempotent writes, per-event dead-lettering.
/// Each event gets its own transaction, so one poison message cannot abort
/// or block the rest of the queue.
pub async fn process_pending(db: &Db, limit: i64) -> Result<usize, sqlx::Error> {
    let email = crate::email::from_env();
    let sms = crate::sms::from_env();
    process_pending_with(db, limit, email.as_ref(), sms.as_ref()).await
}

/// Same as [`process_pending`] with explicit transports, so tests (and the
/// background loop, which builds them for its lifetime) can pin the providers
/// instead of re-reading the environment per batch.
pub async fn process_pending_with(
    db: &Db,
    limit: i64,
    email: &dyn EmailTransport,
    sms: &dyn SmsTransport,
) -> Result<usize, sqlx::Error> {
    let candidates: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM shared.outbox_events \
         WHERE status = 'pending' AND next_attempt_at <= now() \
         ORDER BY next_attempt_at, created_at LIMIT $1",
    )
    .bind(limit)
    .fetch_all(db)
    .await?;

    let mut consumed = 0;
    for id in candidates {
        consumed += process_one(db, id, email, sms).await?;
    }
    Ok(consumed)
}

async fn process_one(
    db: &Db,
    id: Uuid,
    email: &dyn EmailTransport,
    sms: &dyn SmsTransport,
) -> Result<usize, sqlx::Error> {
    let mut tx = db.begin().await?;
    // Re-check under lock: another instance may have consumed it meanwhile.
    let event = sqlx::query_as::<_, OutboxRow>(
        r#"SELECT id, tenant_id, event_type, payload, attempts
           FROM shared.outbox_events
           WHERE id = $1 AND status = 'pending'
           FOR UPDATE SKIP LOCKED"#,
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(event) = event else {
        tx.rollback().await?;
        return Ok(0);
    };

    // School-domain integration/audit events have no notification arm. Acknowledge
    // them as consumed so they do not accumulate in notify.dead_letters (item 7).
    if dispatch::is_intentionally_unmapped(&event.event_type) {
        sqlx::query(
            "UPDATE shared.outbox_events SET status = 'published', published_at = now() WHERE id = $1",
        )
        .bind(event.id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(
            event_id = %event.id,
            event_type = %event.event_type,
            "intentionally-unmapped domain event acknowledged"
        );
        return Ok(1);
    }

    match deliver(&mut tx, &event).await {
        Ok((emails, sms_messages)) => {
            sqlx::query(
                "UPDATE shared.outbox_events SET status = 'published', published_at = now(), last_error = NULL WHERE id = $1",
            )
            .bind(event.id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            // Best-effort extra channels: the in-app rows and the outbox event
            // are already committed, so provider errors are only logged.
            for pending in emails {
                match email
                    .send(&pending.to, &pending.subject, &pending.body)
                    .await
                {
                    Ok(()) => tracing::info!(
                        event_id = %event.id,
                        to = %pending.to,
                        "notification email delivered"
                    ),
                    Err(error) => tracing::warn!(
                        event_id = %event.id,
                        to = %pending.to,
                        %error,
                        "notification email not delivered; in-app notification kept"
                    ),
                }
            }
            for pending in sms_messages {
                match sms.send(&pending.to, &pending.message).await {
                    Ok(()) => tracing::info!(
                        event_id = %event.id,
                        to = %pending.to,
                        "notification SMS delivered"
                    ),
                    Err(error) => tracing::warn!(
                        event_id = %event.id,
                        to = %pending.to,
                        %error,
                        "notification SMS not delivered; in-app notification kept"
                    ),
                }
            }
            Ok(1)
        }
        Err(error) => {
            // Discard partial writes, then record the failure on a clean transaction.
            tx.rollback().await?;
            let attempts = event.attempts + 1;
            let message = error.to_string();
            // Unknown mappings are deterministic (not transient) - dead-letter immediately.
            let permanent = message.contains("no notification mapping for event type");
            let max_attempts = if permanent { 1 } else { MAX_ATTEMPTS };
            tracing::error!(
                event_id = %event.id,
                attempts,
                max_attempts,
                permanent,
                %error,
                "notification delivery failed"
            );

            if attempts >= max_attempts {
                let mut dead = db.begin().await?;
                let dead_lettered: Result<(), sqlx::Error> = async {
                    sqlx::query(
                        r#"INSERT INTO notify.dead_letters (event_id, event_type, error, payload, tenant_id)
                           VALUES ($1, $2, $3, $4, $5)
                           ON CONFLICT (event_id) DO UPDATE SET error = EXCLUDED.error, created_at = now(), tenant_id = EXCLUDED.tenant_id"#,
                    )
                    .bind(event.id)
                    .bind(&event.event_type)
                    .bind(&message)
                    .bind(&event.payload)
                    .bind(event.tenant_id)
                    .execute(&mut *dead)
                    .await?;
                    sqlx::query(
                        "UPDATE shared.outbox_events \
                         SET status = 'failed', attempts = $2, last_error = $3 \
                         WHERE id = $1",
                    )
                    .bind(event.id)
                    .bind(attempts)
                    .bind(&message)
                    .execute(&mut *dead)
                    .await?;
                    dead.commit().await?;
                    Ok(())
                }
                .await;

                if let Err(persist_err) = dead_lettered {
                    // Do not block the queue on dead-letter persistence failure:
                    // reschedule the event with backoff so it is retried.
                    tracing::error!(
                        event_id = %event.id,
                        error = %persist_err,
                        "failed to persist dead-letter; rescheduling event"
                    );
                    let delay = backoff_seconds(attempts);
                    let mut retry = db.begin().await?;
                    sqlx::query(
                        "UPDATE shared.outbox_events \
                         SET attempts = $2, last_error = $3, next_attempt_at = now() + make_interval(secs => $4) \
                         WHERE id = $1",
                    )
                    .bind(event.id)
                    .bind(attempts)
                    .bind(&message)
                    .bind(delay as f64)
                    .execute(&mut *retry)
                    .await?;
                    retry.commit().await?;
                }
            } else {
                let delay = backoff_seconds(attempts);
                let mut retry = db.begin().await?;
                sqlx::query(
                    "UPDATE shared.outbox_events \
                     SET attempts = $2, last_error = $3, next_attempt_at = now() + make_interval(secs => $4) \
                     WHERE id = $1",
                )
                .bind(event.id)
                .bind(attempts)
                .bind(&message)
                .bind(delay as f64)
                .execute(&mut *retry)
                .await?;
                retry.commit().await?;
                tracing::warn!(
                    event_id = %event.id,
                    attempts,
                    delay_seconds = delay,
                    "outbox event scheduled for retry"
                );
            }
            Ok(1)
        }
    }
}

async fn deliver(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    event: &OutboxRow,
) -> Result<(Vec<PendingEmail>, Vec<PendingSms>), sqlx::Error> {
    // Most producers address the employee, not the login: resolve
    // employee_id -> user_id so the generic dispatch arm has a recipient.
    let mut payload = event.payload.clone();
    let has_recipient = [
        "recipient_id",
        "approver_user_id",
        "requested_by",
        "assigned_to",
        "user_id",
    ]
    .iter()
    .any(|field| {
        payload
            .get(*field)
            .and_then(Value::as_str)
            .is_some_and(|v| Uuid::parse_str(v).is_ok())
    });
    if !has_recipient
        && let Some(employee_id) = payload
            .get("employee_id")
            .and_then(Value::as_str)
            .and_then(|v| Uuid::parse_str(v).ok())
        && let Ok(Some(Some(user_id))) = sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT user_id FROM emp.employees WHERE id = $1 AND tenant_id = $2",
        )
        .bind(employee_id)
        .bind(event.tenant_id)
        .fetch_optional(&mut **tx)
        .await
    {
        payload["recipient_id"] = serde_json::json!(user_id);
    }
    let event = OutboxRow {
        payload,
        ..event.clone()
    };
    // An event type nobody maps would otherwise be marked delivered with zero
    // notifications written; fail it into dead letters instead.
    if !dispatch::is_known(&event.event_type) {
        return Err(sqlx::Error::Protocol(format!(
            "no notification mapping for event type {}",
            event.event_type
        )));
    }
    // Tenant-customised templates win over the built-in dispatch wording;
    // rendering uses payload primitives only ({days}, {status}, ...).
    let template: Option<(String, String)> = sqlx::query_as(
        r#"SELECT title, body FROM notify.templates
           WHERE tenant_id = $1 AND template_key = $2 AND is_active"#,
    )
    .bind(event.tenant_id)
    .bind(&event.event_type)
    .fetch_optional(&mut **tx)
    .await?;
    let mut emails = Vec::new();
    let mut sms_messages = Vec::new();
    let notifications = dispatch::dispatch(&event.event_type, &event.payload);
    if notifications.is_empty() {
        tracing::warn!(
            event_id = %event.id,
            event_type = %event.event_type,
            tenant_id = %event.tenant_id,
            "known outbox event produced no notification recipients; acknowledging without delivery"
        );
    }
    for mut notification in notifications {
        if let Some((title, body)) = &template {
            notification.title = crate::api::render_template(title, &event.payload);
            notification.body = crate::api::render_template(body, &event.payload);
        }
        let inserted = sqlx::query(
            r#"INSERT INTO notify.notifications
               (tenant_id, recipient_id, event_id, category, title, body, entity_type, entity_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               ON CONFLICT DO NOTHING"#,
        )
        .bind(event.tenant_id)
        .bind(notification.recipient_id)
        .bind(event.id)
        .bind(notification.category)
        .bind(&notification.title)
        .bind(&notification.body)
        .bind(notification.entity_type)
        .bind(notification.entity_id)
        .execute(&mut **tx)
        .await?
        .rows_affected()
            > 0;
        // A redelivered event already wrote its in-app row: do not email twice.
        if !inserted {
            continue;
        }
        match recipient_channels(
            tx,
            event.tenant_id,
            &event.event_type,
            notification.recipient_id,
        )
        .await
        {
            Ok(channels) => {
                if let Some(to) = channels.email {
                    emails.push(PendingEmail {
                        to,
                        subject: notification.title.clone(),
                        body: notification.body.clone(),
                    });
                }
                if let Some(to) = channels.phone {
                    sms_messages.push(PendingSms {
                        to,
                        message: format!("{}: {}", notification.title, notification.body),
                    });
                }
            }
            // The in-app notification is the contract; a contact lookup problem
            // must not fail the event into dead letters.
            Err(error) => tracing::warn!(
                event_id = %event.id,
                %error,
                "recipient contact lookup failed; in-app notification kept"
            ),
        }
    }
    Ok((emails, sms_messages))
}

#[derive(Default)]
struct RecipientChannels {
    email: Option<String>,
    phone: Option<String>,
}

/// Recipient contacts when the user exists and their preferences opt in for
/// this event. Preference shape is free-form: `channels.<event key>.<channel>`,
/// with the event key being the event type with dots replaced by underscores
/// (`leave.decided` -> `leave_decided`). Default is off: no provider or UI
/// promises delivery.
///
/// `auth.users` has no `phone` column today, so `phone` is normally `None` and
/// SMS is skipped; the row is read as JSON so a future column starts working
/// without changing this query.
async fn recipient_channels(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    event_type: &str,
    user_id: Uuid,
) -> Result<RecipientChannels, sqlx::Error> {
    let row: Option<(String, Option<String>, Value)> = sqlx::query_as(
        r#"SELECT u.email, to_jsonb(u) ->> 'phone', COALESCE(p.preferences, '{}'::jsonb)
           FROM auth.users u
           LEFT JOIN notify.notification_preferences p
             ON p.user_id = u.id AND p.tenant_id = u.tenant_id
           WHERE u.id = $1 AND u.tenant_id = $2"#,
    )
    .bind(user_id)
    .bind(tenant_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((email, phone, preferences)) = row else {
        return Ok(RecipientChannels::default());
    };
    let email = (!email.trim().is_empty() && channel_allowed(&preferences, event_type, "email"))
        .then_some(email);
    let phone = phone
        .filter(|phone| !phone.trim().is_empty())
        .filter(|_| channel_allowed(&preferences, event_type, "sms"));
    Ok(RecipientChannels { email, phone })
}

fn channel_allowed(preferences: &Value, event_type: &str, channel: &str) -> bool {
    let key = event_type.replace('.', "_");
    preferences
        .get("channels")
        .and_then(|channels| channels.get(&key))
        .and_then(|settings| settings.get(channel))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

/// Background loop started by the service binary.
/// Consumes the master outbox and every active tenant database's outbox, so
/// events written inside a tenant database are delivered too.
pub async fn run(db: Db) {
    let pools = TenantPools::new(db.clone(), 3);
    // One transport per channel for the loop's lifetime: the HTTP clients are
    // reused and a disabled transport logs its message once, not on every batch.
    let email = crate::email::from_env();
    let sms = crate::sms::from_env();
    let mut ticker = tokio::time::interval(Duration::from_secs(5));
    loop {
        ticker.tick().await;
        // MASTER relay: this batch spans EVERY tenant (rows carry their own
        // tenant_id), so it must NOT enter a single `with_tenant_context` GUC —
        // that would hide other tenants' rows under the fail-closed RLS policy.
        // It runs on the privileged control pool; in production that role is a
        // dedicated non-superuser BYPASSRLS system/migrator role (see the
        // `runtime_roles` test), not the per-tenant hrms_<slug>_* role. The
        // per-tenant loop below DOES scope each batch to its tenant.
        match process_pending_with(&db, 50, email.as_ref(), sms.as_ref()).await {
            Ok(0) => {}
            Ok(count) => tracing::info!(count, "outbox events consumed (master)"),
            Err(error) => tracing::error!(%error, "outbox consumption failed; will retry"),
        }
        let tenants: Vec<Uuid> = sqlx::query_scalar(
            "SELECT tenant_id FROM shared.tenant_databases WHERE status = 'active'",
        )
        .fetch_all(&db)
        .await
        .unwrap_or_default();
        for tenant in tenants {
            match pools.pool_for(tenant).await {
                Ok(pool) => {
                    // Bind the tenant GUC for the whole batch: after migration
                    // 0092 the fail-closed RLS policy hides rows when the
                    // context is empty, including for the background relay.
                    let outcome = hrms_database::with_tenant_context(
                        tenant,
                        process_pending_with(&pool, 50, email.as_ref(), sms.as_ref()),
                    )
                    .await;
                    match outcome {
                        Ok(0) => {}
                        Ok(count) => {
                            tracing::info!(count, %tenant, "outbox events consumed (tenant)")
                        }
                        Err(error) => {
                            tracing::error!(%error, %tenant, "tenant outbox consumption failed; will retry")
                        }
                    }
                }
                Err(error) => {
                    tracing::debug!(%error, %tenant, "tenant database unavailable for outbox")
                }
            }
        }
    }
}
