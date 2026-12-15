use axum::Router;
use axum::extract::Extension;
use axum::http::StatusCode;
use axum::routing::get;
use hrms_database::{Db, bind_addr, health};
use hrms_security::JwtConfig;

mod modules;
mod openapi;

async fn openapi_docs() -> axum::Json<serde_json::Value> {
    crate::openapi::serve().await
}

async fn healthz() -> StatusCode {
    StatusCode::OK
}

async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\nhrms_db_pool_connections {size}\n# TYPE hrms_db_pool_idle gauge\nhrms_db_pool_idle {idle}\n"
    )
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();
    let db = hrms_database::connect_with_migrations().await?;
    let jwt = JwtConfig::from_env();
    let internal_token = std::env::var("INTERNAL_SERVICE_TOKEN")
        .expect("INTERNAL_SERVICE_TOKEN must be set (see .env.example)");
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    let app = Router::new()
        .merge(hrms_employee::api::domain_router(db.clone(), jwt.clone(), internal_token.clone()))
        .merge(hrms_leave::api::domain_router(db.clone(), jwt.clone(), internal_token.clone()))
        .merge(hrms_attendance::api::domain_router(db.clone(), jwt.clone(), internal_token.clone()))
        .merge(hrms_onboarding::api::domain_router(db.clone(), jwt.clone(), internal_token.clone()))
        .merge(modules::workforce::routes(db.clone(), jwt.clone()))
        .merge(modules::locations::routes(db.clone(), jwt.clone()))
        .route("/api/v1/people-workforce/openapi.json", get(openapi_docs))
        .route("/healthz", get(healthz))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .layer(Extension(pools))
        .layer(Extension(db.clone()));
    let addr = bind_addr("0.0.0.0:8083");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "people-workforce service listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
