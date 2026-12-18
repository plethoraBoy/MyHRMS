use hrms_database::bind_addr;
use hrms_organization::api;
use hrms_security::JwtConfig;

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
    // Subscription lifecycle: trial expiry, period-end cancellation, renewals.
    let lifecycle_db = db.clone();
    tokio::spawn(async move {
        loop {
            api::subscription_lifecycle_tick(&lifecycle_db).await;
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
    // Retention execution: applies configured retention policies per tenant
    // database. The run ledger makes repeated passes idempotent.
    let retention_db = db.clone();
    let retention_pools = hrms_database::TenantPools::new(db.clone(), 2);
    tokio::spawn(async move {
        let interval = std::env::var("RETENTION_WORKER_INTERVAL_SECS")
            .ok()
            .and_then(|value| value.parse::<u64>().ok())
            .filter(|seconds| *seconds > 0)
            .unwrap_or(3600);
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(interval));
        loop {
            ticker.tick().await;
            api::retention_tick(&retention_db, &retention_pools).await;
        }
    });
    let app = api::router(db, jwt, internal_token).layer(axum::Extension(pools));
    let addr = bind_addr("0.0.0.0:8082");
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "organization service listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
