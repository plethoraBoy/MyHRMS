//! Database-backed API tests for the organization service.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
use hrms_security::{JwtConfig, issue};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const INTERNAL_TOKEN: &str = "integration-internal-token";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    api::router(db, jwt_config(), INTERNAL_TOKEN.into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

fn token(tenant: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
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
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"))
        .body(
            body.map(|b| Body::from(b.to_string()))
                .unwrap_or_else(Body::empty),
        )
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn creating_a_company_requires_organization_manage(db: PgPool) {
    let tenant = seed_tenant(&db, "acme").await;
    let employee = token(tenant, &["employee"], &["employee.view"]);
    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/organization/companies",
        &employee,
        Some(serde_json::json!({ "name": "Acme", "country_code": "IN" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../migrations")]
async fn companies_are_isolated_by_tenant(db: PgPool) {
    let tenant_a = seed_tenant(&db, "alpha").await;
    let tenant_b = seed_tenant(&db, "beta").await;
    let admin = |tenant| {
        token(
            tenant,
            &["tenant_admin"],
            &["organization.manage", "employee.view"],
        )
    };

    let (created, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organization/companies",
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Alpha Corp", "country_code": "IN" })),
    )
    .await;
    assert_eq!(created, StatusCode::CREATED);

    let (_, listed_a) = send(
        app(db.clone()),
        "GET",
        "/api/v1/organization/companies?page=1&per_page=10",
        &admin(tenant_a),
        None,
    )
    .await;
    let (_, listed_b) = send(
        app(db),
        "GET",
        "/api/v1/organization/companies?page=1&per_page=10",
        &admin(tenant_b),
        None,
    )
    .await;
    assert_eq!(listed_a["data"].as_array().unwrap().len(), 1);
    assert_eq!(listed_b["data"].as_array().unwrap().len(), 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn department_cannot_reference_another_tenants_company(db: PgPool) {
    let tenant_a = seed_tenant(&db, "alpha").await;
    let tenant_b = seed_tenant(&db, "beta").await;
    let admin = |tenant| {
        token(
            tenant,
            &["tenant_admin"],
            &["organization.manage", "employee.view"],
        )
    };

    let (_, company) = send(
        app(db.clone()),
        "POST",
        "/api/v1/organization/companies",
        &admin(tenant_a),
        Some(serde_json::json!({ "name": "Alpha Corp", "country_code": "IN" })),
    )
    .await;
    let company_id = company["data"]["id"].as_str().unwrap().to_string();

    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/organization/departments",
        &admin(tenant_b),
        Some(serde_json::json!({ "company_id": company_id, "name": "Eng", "code": "ENG" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn list_pagination_accepts_query_strings(db: PgPool) {
    let tenant = seed_tenant(&db, "acme").await;
    let admin = token(
        tenant,
        &["tenant_admin"],
        &["organization.manage", "employee.view"],
    );
    for name in ["One", "Two", "Three"] {
        send(
            app(db.clone()),
            "POST",
            "/api/v1/organization/companies",
            &admin,
            Some(serde_json::json!({ "name": name, "country_code": "IN" })),
        )
        .await;
    }
    let (status, body) = send(
        app(db),
        "GET",
        "/api/v1/organization/companies?page=1&per_page=2",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"].as_array().unwrap().len(), 2);
}
