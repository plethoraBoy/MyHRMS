//! Database-backed tests for the notification outbox consumer and API.

use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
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
