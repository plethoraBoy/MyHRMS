//! Item 11: events written through the shared outbox helper carry an explicit
//! `schema_version` (default 1).

use hrms_database::{enqueue_event, run_migrations};
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn new_outbox_event_carries_schema_version_one(db: PgPool) {
    run_migrations(&db).await.expect("migrations");
    let tenant = Uuid::new_v4();
    enqueue_event(
        &db,
        tenant,
        "test.aggregate",
        Uuid::new_v4(),
        "test.event",
        serde_json::json!({ "ok": true }),
    )
    .await
    .expect("enqueue_event");

    let version: i32 = sqlx::query_scalar(
        "SELECT schema_version FROM shared.outbox_events \
         WHERE tenant_id = $1 AND event_type = 'test.event'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .expect("row");

    assert_eq!(version, 1, "new outbox events default to schema_version 1");
}
