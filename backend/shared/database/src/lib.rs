use std::time::Duration;

use hrms_common::ApiError;
use sqlx::types::Json;
use uuid::Uuid;

pub type Db = sqlx::PgPool;

pub fn database_url() -> String {
    std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://hrms:change-me-in-local-dev@localhost:5432/hrms".to_owned()
    })
}

pub fn bind_addr(default: &str) -> String {
    std::env::var("BIND_ADDR").unwrap_or_else(|_| default.to_owned())
}

/// Every service calls this on startup so migrations are always applied before traffic.
pub async fn connect_with_migrations() -> Result<Db, sqlx::Error> {
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(10)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&database_url())
        .await?;
    sqlx::migrate!("../../migrations").run(&db).await?;
    Ok(db)
}

/// Transactional outbox: call with the *same* executor used by the business write.
pub async fn enqueue_event<'e, E>(
    executor: E,
    tenant_id: Uuid,
    aggregate_type: &str,
    aggregate_id: Uuid,
    event_type: &str,
    payload: serde_json::Value,
) -> Result<(), sqlx::Error>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        r#"INSERT INTO shared.outbox_events
           (tenant_id, aggregate_type, aggregate_id, event_type, payload)
           VALUES ($1, $2, $3, $4, $5)"#,
    )
    .bind(tenant_id)
    .bind(aggregate_type)
    .bind(aggregate_id)
    .bind(event_type)
    .bind(Json(payload))
    .execute(executor)
    .await?;
    Ok(())
}

/// Preserve PostgreSQL constraint failures as stable API errors; never leak SQL text.
pub fn map_db_error(e: sqlx::Error) -> ApiError {
    match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a record with these unique values already exists".into())
        }
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23503") => {
            ApiError::Validation("referenced record does not exist".into())
        }
        _ => {
            tracing::error!(error = %e, "database error");
            ApiError::Internal
        }
    }
}

pub async fn health(db: &Db) -> bool {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(db)
        .await
        .is_ok()
}
