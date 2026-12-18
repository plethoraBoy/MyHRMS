use hrms_auth::{api, bootstrap};
use hrms_database::bind_addr;
use hrms_security::JwtConfig;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let db = hrms_database::connect_with_migrations().await?;

    if std::env::args().nth(1).as_deref() == Some("bootstrap") {
        bootstrap::run(&db).await?;
        return Ok(());
    }

    let jwt = JwtConfig::from_env();
    let internal_token = std::env::var("INTERNAL_SERVICE_TOKEN")
        .expect("INTERNAL_SERVICE_TOKEN must be set (see .env.example)");
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    let scim_token = std::env::var("SCIM_TOKEN").ok();
    let app = api::router(db, jwt, internal_token)
        .layer(axum::Extension(pools))
        .layer(axum::Extension(api::ScimToken(scim_token)));

    let addr = bind_addr("0.0.0.0:8081");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "auth service listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
