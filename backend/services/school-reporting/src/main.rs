use hrms_database::bind_addr;
use hrms_school_reporting::api;
use hrms_security::JwtConfig;
use std::sync::Arc;

pub use hrms_school_reporting::api::AppState;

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
    let state = Arc::new(AppState {
        http: reqwest::Client::new(),
        org_url: std::env::var("ORG_URL").unwrap_or_else(|_| "http://organization:8082".into()),
    });
    let app = api::router(db, jwt, internal_token)
        .layer(axum::Extension(pools))
        .layer(axum::Extension(state));
    let addr = bind_addr("0.0.0.0:8099");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "school reporting service listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
