//! Database-backed tests for employee CSV export/import. Organization and
//! auth services are stubbed; the employee router reads their URLs from env.

use axum::body::{Body, to_bytes};
use axum::extract::Path;
use axum::http::{Request, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use hrms_employee::api;
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL: &str = "integration-internal-token";

async fn stub_org() -> String {
    async fn company(Path(_id): Path<Uuid>) -> Json<Value> {
        Json(json!({ "data": { "id": _id, "name": "Co", "country_code": "IN" } }))
    }
    let app = Router::new().route("/internal/companies/{id}", get(company));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

async fn stub_auth() -> String {
    async fn create_user() -> Json<Value> {
        Json(json!({ "data": { "user_id": Uuid::new_v4() } }))
    }
    let app = Router::new().route("/internal/users", post(create_user));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

async fn send(
    app: Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let response = app
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {token}"))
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
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn csv_import_reports_per_row_and_export_round_trips(db: PgPool) {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'Bulk Co', 'bulk-co')")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let company_id: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Bulk Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();

    let org_url = stub_org().await;
    let auth_url = stub_auth().await;
    unsafe {
        std::env::set_var("ORG_URL", &org_url);
        std::env::set_var("AUTH_URL", &auth_url);
    }
    let app = || api::router(db.clone(), jwt_config(), INTERNAL.into());
    let hr = token(
        tenant,
        &["hr_manager"],
        &["employee.create", "employee.view", "reports.export"],
    );

    let csv = format!(
        "employee_number,first_name,last_name,joining_date,designation,company_id\n\
         EMP-100,Ada,Lovelace,2026-01-05,Engineer,{company_id}\n\
         EMP-101,Bad,Row,2026-01-05,Engineer,not-a-uuid\n\
         EMP-100,Dup,Row,2026-01-05,Engineer,{company_id}\n"
    );
    let (status, result) = send(
        app(),
        "POST",
        "/api/v1/employees/import",
        &hr,
        Some(json!({ "csv": csv })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["data"]["total"], 3);
    assert_eq!(result["data"]["created"], 1);
    assert_eq!(result["data"]["failed"], 2);
    let errors = result["data"]["errors"].as_array().unwrap();
    assert_eq!(errors[0]["row"], 3);
    assert_eq!(errors[1]["row"], 4);

    let (status, exported) = send(app(), "GET", "/api/v1/employees/export.csv", &hr, None).await;
    assert_eq!(status, StatusCode::OK, "{exported}");
    let csv_out = exported["data"].as_str().unwrap();
    assert!(csv_out.starts_with("employee_number,first_name"));
    assert!(csv_out.contains("EMP-100,Ada,,Lovelace"));
    assert!(!csv_out.contains("EMP-101"));

    let viewer = token(tenant, &["employee"], &["employee.view"]);
    let (status, _) = send(app(), "GET", "/api/v1/employees/export.csv", &viewer, None).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "export requires reports.export"
    );
}
