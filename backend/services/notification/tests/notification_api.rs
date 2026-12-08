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
    let tenant_b = Uuid::new_v4();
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
