//! Database-backed tests for the school-core API (institutions).
//! First integration coverage for this service: CRUD basics, authorization,
//! validation and cross-tenant isolation.

use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_security::{JwtConfig, issue};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn token(tenant: Uuid, user: Uuid, perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
        tenant,
        vec!["tenant_admin".into()],
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    let tenant = Uuid::new_v4();
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, $2, $3)")
        .bind(tenant)
        .bind(slug)
        .bind(slug)
        .execute(db)
        .await
        .unwrap();
    tenant
}

fn app(db: PgPool) -> axum::Router {
    hrms_school_core::api::router(db, jwt_config(), "test-internal-token".into())
}

async fn send(
    app: axum::Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    let response = app
        .oneshot(
            request
                .header("content-type", "application/json")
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
async fn institutions_crud_is_authorized_and_tenant_isolated(db: PgPool) {
    let tenant_a = seed_tenant(&db, "school-a").await;
    let tenant_b = seed_tenant(&db, "school-b").await;
    let admin = token(
        tenant_a,
        Uuid::new_v4(),
        &["school.institutions.create", "school.institutions.view"],
    );
    let viewer_b = token(tenant_b, Uuid::new_v4(), &["school.institutions.view"]);
    let unprivileged = token(tenant_a, Uuid::new_v4(), &[]);

    // Unauthenticated and unprivileged callers are refused.
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/schools", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/schools",
        Some(&unprivileged),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Create: the code is trimmed and uppercased, the tenant comes from the token.
    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/schools",
        Some(&admin),
        Some(json!({ "name": "Main Campus", "code": " main " })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["data"]["code"], "MAIN");
    assert_eq!(created["data"]["tenant_id"], tenant_a.to_string());

    // Duplicate code in the same tenant is a conflict.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/schools",
        Some(&admin),
        Some(json!({ "name": "Second Campus", "code": "MAIN" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Validation: an empty name is refused.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/schools",
        Some(&admin),
        Some(json!({ "name": "  ", "code": "X1" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // List is tenant-scoped: A sees its institution, B sees none.
    let (status, list_a) = send(
        app(db.clone()),
        "GET",
        "/api/v1/schools?search=main",
        Some(&admin),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list_a["data"]["data"].as_array().unwrap().len(), 1);
    assert_eq!(list_a["data"]["meta"]["total"], 1);

    let (status, list_b) = send(
        app(db.clone()),
        "GET",
        "/api/v1/schools",
        Some(&viewer_b),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list_b["data"]["data"].as_array().unwrap().len(), 0);
}
