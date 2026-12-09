//! Apply the versioned migration set to any database (master or tenant).
//! Usage: TARGET_DATABASE_URL=postgres://... cargo run -p hrms-database --example migrate

#[tokio::main]
async fn main() {
    let url = std::env::var("TARGET_DATABASE_URL")
        .expect("set TARGET_DATABASE_URL to the database to migrate");
    let db = sqlx::postgres::PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("connect");
    hrms_database::run_migrations(&db).await.expect("migrate");
    let version = hrms_database::schema_version(&db).await.expect("version");
    println!("schema version: {version}");
}
