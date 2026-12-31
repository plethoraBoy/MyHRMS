//! Database-backed tests for the notification outbox consumer and API.

use std::future::Future;
use std::pin::Pin;
use std::sync::Mutex;

use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_notification::email::EmailTransport;
use hrms_notification::sms::SmsTransport;
use hrms_notification::{api, worker};
use hrms_security::{JwtConfig, issue};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn token(tenant: Uuid, user: Uuid) -> String {
    issue(
        &JwtConfig {
            secret: "integration-test-secret-at-least-32b".into(),
            issuer: "hrms-test".into(),
        },
        user,
        tenant,
        vec!["employee".into()],
        vec![],
        0,
        900,
    )
    .unwrap()
}

async fn seed_tenant(db: &PgPool, tenant: Uuid) {
    let slug = format!("t-{}", &tenant.simple().to_string()[..12]);
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(&slug)
        .bind(&slug)
        .execute(db)
        .await
        .unwrap();
}

async fn enqueue(db: &PgPool, tenant: Uuid, event_type: &str, payload: Value) -> Uuid {
    sqlx::query_scalar(
        r#"INSERT INTO shared.outbox_events
           (tenant_id, aggregate_type, aggregate_id, event_type, payload)
           VALUES ($1, 'leave_request', $2, $3, $4) RETURNING id"#,
    )
    .bind(tenant)
    .bind(Uuid::new_v4())
    .bind(event_type)
    .bind(payload)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn insert_notification(db: &PgPool, tenant: Uuid, recipient: Uuid, title: &str) -> Uuid {
    sqlx::query_scalar(
        r#"INSERT INTO notify.notifications (tenant_id, recipient_id, category, title, body)
           VALUES ($1, $2, 'leave', $3, 'body') RETURNING id"#,
    )
    .bind(tenant)
    .bind(recipient)
    .bind(title)
    .fetch_one(db)
    .await
    .unwrap()
}

#[sqlx::test(migrations = "../../migrations")]
async fn outbox_event_notifies_exactly_once_even_on_redelivery(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    let event = enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    assert_eq!(worker::process_pending(&db, 10).await.unwrap(), 1);
    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.outbox_events WHERE id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "published");
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notify.notifications WHERE event_id = $1 AND recipient_id = $2",
    )
    .bind(event)
    .bind(recipient)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(count, 1);

    // Simulate at-least-once redelivery: the consumer must not duplicate.
    sqlx::query("UPDATE shared.outbox_events SET status = 'pending' WHERE id = $1")
        .bind(event)
        .execute(&db)
        .await
        .unwrap();
    worker::process_pending(&db, 10).await.unwrap();
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notify.notifications WHERE event_id = $1 AND recipient_id = $2",
    )
    .bind(event)
    .bind(recipient)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(count, 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn unknown_event_is_consumed_without_side_effects(db: PgPool) {
    let event = enqueue(
        &db,
        Uuid::new_v4(),
        "employee.created",
        serde_json::json!({}),
    )
    .await;
    worker::process_pending(&db, 10).await.unwrap();
    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.outbox_events WHERE id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "published");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM notify.notifications")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(count, 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn school_integration_event_is_acknowledged_not_dead_lettered(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let event = enqueue(
        &db,
        tenant,
        "school.student.created",
        serde_json::json!({ "student_id": Uuid::new_v4() }),
    )
    .await;

    let consumed = worker::process_pending(&db, 10).await.unwrap();
    assert_eq!(consumed, 1, "the school event is consumed/acknowledged");

    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.outbox_events WHERE id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "published");

    let dead: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notify.dead_letters WHERE event_id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(dead, 0, "known-unmapped school events must not dead-letter");

    let notifications: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notify.notifications WHERE event_id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(
        notifications, 0,
        "no notification arm exists for school events"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn api_returns_only_the_callers_notifications(db: PgPool) {
    let tenant_a = Uuid::new_v4();
    seed_tenant(&db, tenant_a).await;
    let tenant_b = Uuid::new_v4();
    seed_tenant(&db, tenant_b).await;
    let me = Uuid::new_v4();
    let someone = Uuid::new_v4();
    insert_notification(&db, tenant_a, me, "mine").await;
    insert_notification(&db, tenant_a, someone, "colleague").await;
    let foreign = insert_notification(&db, tenant_b, me, "other tenant").await;

    let get = |uri: &'static str| {
        let app = api::router(
            db.clone(),
            JwtConfig {
                secret: "integration-test-secret-at-least-32b".into(),
                issuer: "hrms-test".into(),
            },
        );
        let token = token(tenant_a, me);
        async move {
            app.oneshot(
                Request::builder()
                    .uri(uri)
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
        }
    };

    let response = get("/api/v1/notifications?page=1&per_page=50").await;
    assert_eq!(response.status(), StatusCode::OK);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap()).unwrap();
    let titles: Vec<&str> = body["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles, vec!["mine"]);

    // A notification outside tenant/recipient scope cannot be marked read.
    let app = api::router(
        db.clone(),
        JwtConfig {
            secret: "integration-test-secret-at-least-32b".into(),
            issuer: "hrms-test".into(),
        },
    );
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/notifications/{foreign}/read"))
                .header("authorization", format!("Bearer {}", token(tenant_a, me)))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn tenant_template_overrides_dispatch_wording(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Tpl Co', 'tpl-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let recipient = Uuid::new_v4();
    let request_id = Uuid::new_v4();

    let jwt = || JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    };
    let admin = issue(
        &jwt(),
        Uuid::new_v4(),
        tenant,
        vec!["hr_manager".into()],
        vec!["notification.view".into(), "notification.manage".into()],
        0,
        900,
    )
    .unwrap();
    let app = api::router(db.clone(), jwt());
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/notifications/templates")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {admin}"))
                .body(Body::from(
                    serde_json::json!({
                        "template_key": "leave.requested",
                        "title": "Custom: leave awaiting you",
                        "body": "A request of {days} day(s) needs your decision."
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    // Preview renders placeholders without persisting anything.
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/notifications/templates/preview")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {admin}"))
                .body(Body::from(
                    serde_json::json!({ "title": "Hi {name}", "body": "Days: {days}", "variables": { "name": "Ada", "days": 2 } })
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let preview: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(preview["data"]["title"], "Hi Ada");
    assert_eq!(preview["data"]["body"], "Days: 2");

    enqueue(
        &db,
        tenant,
        "leave.requested",
        serde_json::json!({
            "approver_user_id": recipient,
            "request_id": request_id,
            "days": 3
        }),
    )
    .await;
    assert_eq!(worker::process_pending(&db, 10).await.unwrap(), 1);

    let (title, body): (String, String) = sqlx::query_as(
        "SELECT title, body FROM notify.notifications WHERE tenant_id = $1 AND recipient_id = $2",
    )
    .bind(tenant)
    .bind(recipient)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(title, "Custom: leave awaiting you");
    assert_eq!(body, "A request of 3 day(s) needs your decision.");
}

#[sqlx::test(migrations = "../../migrations")]
async fn preferences_round_trip_per_user(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let me = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash) VALUES ($1, $2, 'me@acme.test', 'Me', 'x')",
    )
    .bind(me)
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    let send = |method: &'static str, body: Option<Value>| {
        let app = api::router(
            db.clone(),
            JwtConfig {
                secret: "integration-test-secret-at-least-32b".into(),
                issuer: "hrms-test".into(),
            },
        );
        let token = token(tenant, me);
        async move {
            let response = app
                .oneshot(
                    Request::builder()
                        .method(method)
                        .uri("/api/v1/notifications/preferences")
                        .header("authorization", format!("Bearer {token}"))
                        .header("content-type", "application/json")
                        .body(
                            body.map(|b| Body::from(b.to_string()))
                                .unwrap_or_else(Body::empty),
                        )
                        .unwrap(),
                )
                .await
                .unwrap();
            let status = response.status();
            let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
            (
                status,
                serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null),
            )
        }
    };

    let (status, body) = send("GET", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"], serde_json::json!({}));

    let prefs = serde_json::json!({
        "channels": { "leave_decided": { "email": true, "push": false, "slack": false } },
        "digest": "daily",
    });
    let (status, body) = send("PUT", Some(prefs.clone())).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"], prefs);

    let (status, body) = send("GET", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"], prefs);

    // Non-object bodies are refused.
    let (status, _) = send("PUT", Some(serde_json::json!([1, 2, 3]))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

/// Email transport stub: records sends, or fails them when `fail` is set.
#[derive(Default)]
struct StubEmail {
    sent: Mutex<Vec<(String, String, String)>>,
    fail: bool,
}

impl EmailTransport for StubEmail {
    fn send<'a>(
        &'a self,
        to: &'a str,
        subject: &'a str,
        body: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            if self.fail {
                return Err("email provider is down".into());
            }
            self.sent
                .lock()
                .unwrap()
                .push((to.to_owned(), subject.to_owned(), body.to_owned()));
            Ok(())
        })
    }
}

/// SMS transport stub: records sends, or fails them when `fail` is set.
#[derive(Default)]
struct StubSms {
    sent: Mutex<Vec<(String, String)>>,
    fail: bool,
}

impl SmsTransport for StubSms {
    fn send<'a>(
        &'a self,
        to: &'a str,
        message: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            if self.fail {
                return Err("SMS provider is down".into());
            }
            self.sent
                .lock()
                .unwrap()
                .push((to.to_owned(), message.to_owned()));
            Ok(())
        })
    }
}

async fn seed_user(db: &PgPool, tenant: Uuid, user: Uuid, email: &str) {
    sqlx::query(
        "INSERT INTO auth.users (id, tenant_id, email, full_name, password_hash)
         VALUES ($1, $2, $3, 'User', 'x')",
    )
    .bind(user)
    .bind(tenant)
    .bind(email)
    .execute(db)
    .await
    .unwrap();
}

async fn set_preferences(db: &PgPool, tenant: Uuid, user: Uuid, preferences: Value) {
    sqlx::query(
        "INSERT INTO notify.notification_preferences (user_id, tenant_id, preferences)
         VALUES ($1, $2, $3)",
    )
    .bind(user)
    .bind(tenant)
    .bind(preferences)
    .execute(db)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn email_failure_keeps_in_app_notification_and_publishes_event(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    seed_user(&db, tenant, recipient, "ada@acme.test").await;
    set_preferences(
        &db,
        tenant,
        recipient,
        serde_json::json!({ "channels": { "leave_decided": { "email": true } } }),
    )
    .await;
    let event = enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    let email = StubEmail {
        fail: true,
        ..Default::default()
    };
    assert_eq!(
        worker::process_pending_with(&db, 10, &email, &StubSms::default())
            .await
            .unwrap(),
        1
    );

    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.outbox_events WHERE id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "published");
    let notifications: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notify.notifications WHERE event_id = $1 AND recipient_id = $2",
    )
    .bind(event)
    .bind(recipient)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(notifications, 1);
    let dead_letters: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notify.dead_letters WHERE event_id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(dead_letters, 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn email_preference_opts_the_recipient_in_once(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    seed_user(&db, tenant, recipient, "ada@acme.test").await;
    set_preferences(
        &db,
        tenant,
        recipient,
        serde_json::json!({ "channels": { "leave_decided": { "email": true } } }),
    )
    .await;
    let event = enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    let email = StubEmail::default();
    assert_eq!(
        worker::process_pending_with(&db, 10, &email, &StubSms::default())
            .await
            .unwrap(),
        1
    );
    {
        let sent = email.sent.lock().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].0, "ada@acme.test");
        assert_eq!(sent[0].1, "Leave request approved");
        assert_eq!(sent[0].2, "Your leave request was approved.");
    }

    // Redelivery: the in-app row already exists, so no second email goes out.
    sqlx::query("UPDATE shared.outbox_events SET status = 'pending' WHERE id = $1")
        .bind(event)
        .execute(&db)
        .await
        .unwrap();
    worker::process_pending_with(&db, 10, &email, &StubSms::default())
        .await
        .unwrap();
    assert_eq!(email.sent.lock().unwrap().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn email_defaults_to_off_without_a_preference(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    seed_user(&db, tenant, recipient, "ada@acme.test").await;

    enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    let email = StubEmail::default();
    assert_eq!(
        worker::process_pending_with(&db, 10, &email, &StubSms::default())
            .await
            .unwrap(),
        1
    );
    assert!(email.sent.lock().unwrap().is_empty());
    let notifications: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notify.notifications WHERE recipient_id = $1")
            .bind(recipient)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(notifications, 1);
}

/// `auth.users` has no phone column yet, so the SMS tests add one to their own
/// throw-away database to exercise the delivery path.
async fn add_phone(db: &PgPool, user: Uuid, phone: &str) {
    sqlx::query("ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text")
        .execute(db)
        .await
        .unwrap();
    sqlx::query("UPDATE auth.users SET phone = $1 WHERE id = $2")
        .bind(phone)
        .bind(user)
        .execute(db)
        .await
        .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn sms_failure_keeps_in_app_notification_and_publishes_event(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    seed_user(&db, tenant, recipient, "ada@acme.test").await;
    add_phone(&db, recipient, "+15550100").await;
    set_preferences(
        &db,
        tenant,
        recipient,
        serde_json::json!({ "channels": { "leave_decided": { "sms": true } } }),
    )
    .await;
    let event = enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    let email = StubEmail::default();
    let sms = StubSms {
        fail: true,
        ..Default::default()
    };
    assert_eq!(
        worker::process_pending_with(&db, 10, &email, &sms)
            .await
            .unwrap(),
        1
    );

    let status: String =
        sqlx::query_scalar("SELECT status FROM shared.outbox_events WHERE id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(status, "published");
    let notifications: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notify.notifications WHERE event_id = $1 AND recipient_id = $2",
    )
    .bind(event)
    .bind(recipient)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(notifications, 1);
    let dead_letters: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notify.dead_letters WHERE event_id = $1")
            .bind(event)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(dead_letters, 0);
    assert!(email.sent.lock().unwrap().is_empty());
}

#[sqlx::test(migrations = "../../migrations")]
async fn sms_preference_sends_to_the_recipients_number_once(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    seed_user(&db, tenant, recipient, "ada@acme.test").await;
    add_phone(&db, recipient, "+15550100").await;
    set_preferences(
        &db,
        tenant,
        recipient,
        serde_json::json!({ "channels": { "leave_decided": { "sms": true } } }),
    )
    .await;
    let event = enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    let email = StubEmail::default();
    let sms = StubSms::default();
    assert_eq!(
        worker::process_pending_with(&db, 10, &email, &sms)
            .await
            .unwrap(),
        1
    );
    {
        let sent = sms.sent.lock().unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].0, "+15550100");
        assert_eq!(
            sent[0].1,
            "Leave request approved: Your leave request was approved."
        );
    }
    assert!(email.sent.lock().unwrap().is_empty());

    // Redelivery: the in-app row already exists, so no second SMS goes out.
    sqlx::query("UPDATE shared.outbox_events SET status = 'pending' WHERE id = $1")
        .bind(event)
        .execute(&db)
        .await
        .unwrap();
    worker::process_pending_with(&db, 10, &email, &sms)
        .await
        .unwrap();
    assert_eq!(sms.sent.lock().unwrap().len(), 1);
}

#[sqlx::test(migrations = "../../migrations")]
async fn sms_defaults_to_off_without_a_preference(db: PgPool) {
    let tenant = Uuid::new_v4();
    seed_tenant(&db, tenant).await;
    let recipient = Uuid::new_v4();
    seed_user(&db, tenant, recipient, "ada@acme.test").await;
    add_phone(&db, recipient, "+15550100").await;

    enqueue(
        &db,
        tenant,
        "leave.decided",
        serde_json::json!({
            "recipient_id": recipient,
            "request_id": Uuid::new_v4(),
            "status": "approved",
        }),
    )
    .await;

    let email = StubEmail::default();
    let sms = StubSms::default();
    assert_eq!(
        worker::process_pending_with(&db, 10, &email, &sms)
            .await
            .unwrap(),
        1
    );
    assert!(sms.sent.lock().unwrap().is_empty());
    let notifications: i64 =
        sqlx::query_scalar("SELECT count(*) FROM notify.notifications WHERE recipient_id = $1")
            .bind(recipient)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(notifications, 1);
}
