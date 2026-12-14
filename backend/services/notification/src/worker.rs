use std::time::Duration;

use hrms_database::{Db, TenantPools};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::dispatch;

#[derive(Debug, Clone, FromRow)]
struct OutboxRow {
    id: Uuid,
    tenant_id: Uuid,
    event_type: String,
    payload: Value,
}

/// Consumes pending outbox events exactly like a broker consumer would:
/// at-least-once delivery, idempotent writes, per-event dead-lettering.
/// Each event gets its own transaction, so one poison message cannot abort
/// or block the rest of the queue.
pub async fn process_pending(db: &Db, limit: i64) -> Result<usize, sqlx::Error> {
    let candidates: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM shared.outbox_events WHERE status = 'pending' ORDER BY created_at LIMIT $1",
    )
    .bind(limit)
    .fetch_all(db)
    .await?;

    let mut consumed = 0;
    for id in candidates {
        consumed += process_one(db, id).await?;
    }
    Ok(consumed)
}

async fn process_one(db: &Db, id: Uuid) -> Result<usize, sqlx::Error> {
    let mut tx = db.begin().await?;
    // Re-check under lock: another instance may have consumed it meanwhile.
    let event = sqlx::query_as::<_, OutboxRow>(
        r#"SELECT id, tenant_id, event_type, payload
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

    match deliver(&mut tx, &event).await {
        Ok(()) => {
            sqlx::query(
                "UPDATE shared.outbox_events SET status = 'published', published_at = now() WHERE id = $1",
            )
            .bind(event.id)
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            Ok(1)
        }
        Err(error) => {
            // Discard partial writes, then record the failure on a clean transaction.
            tx.rollback().await?;
            tracing::error!(event_id = %event.id, %error, "notification delivery failed");
            let mut dead = db.begin().await?;
            sqlx::query(
                r#"INSERT INTO notify.dead_letters (event_id, event_type, error, payload, tenant_id)
                   VALUES ($1, $2, $3, $4, $5)
                   ON CONFLICT (event_id) DO UPDATE SET error = EXCLUDED.error, created_at = now(), tenant_id = EXCLUDED.tenant_id"#,
            )
            .bind(event.id)
            .bind(&event.event_type)
            .bind(error.to_string())
            .bind(&event.payload)
            .bind(event.tenant_id)
            .execute(&mut *dead)
            .await?;
            // Park the event so a poison message cannot block the queue.
            sqlx::query("UPDATE shared.outbox_events SET status = 'failed' WHERE id = $1")
                .bind(event.id)
                .execute(&mut *dead)
                .await?;
            dead.commit().await?;
            Ok(1)
        }
    }
}

async fn deliver(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    event: &OutboxRow,
) -> Result<(), sqlx::Error> {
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
    for mut notification in dispatch::dispatch(&event.event_type, &event.payload) {
        if let Some((title, body)) = &template {
            notification.title = crate::api::render_template(title, &event.payload);
            notification.body = crate::api::render_template(body, &event.payload);
        }
        sqlx::query(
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
        .await?;
    }
    Ok(())
}

/// Background loop started by the service binary.
/// Consumes the master outbox and every active tenant database's outbox, so
/// events written inside a tenant database are delivered too.
pub async fn run(db: Db) {
    let pools = TenantPools::new(db.clone(), 3);
    let mut ticker = tokio::time::interval(Duration::from_secs(5));
    loop {
        ticker.tick().await;
        match process_pending(&db, 50).await {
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
                Ok(pool) => match process_pending(&pool, 50).await {
                    Ok(0) => {}
                    Ok(count) => tracing::info!(count, %tenant, "outbox events consumed (tenant)"),
                    Err(error) => {
                        tracing::error!(%error, %tenant, "tenant outbox consumption failed; will retry")
                    }
                },
                Err(error) => {
                    tracing::debug!(%error, %tenant, "tenant database unavailable for outbox")
                }
            }
        }
    }
}
