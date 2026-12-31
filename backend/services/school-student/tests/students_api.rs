//! Database-backed tests for the school-student service: student lifecycle,
//! guardians, authorization and tenant isolation.

use axum::Router;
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

fn app(db: PgPool) -> Router {
    hrms_school_student::api::router(db, jwt_config(), "integration-internal-token".into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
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

async fn seed_user(db: &PgPool, tenant: Uuid, email: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash) \
         VALUES ($1, $2, 'Test User', 'hash') RETURNING id",
    )
    .bind(tenant)
    .bind(email)
    .fetch_one(db)
    .await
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

const ALL_STUDENT_PERMS: &[&str] = &[
    "school.students.create",
    "school.students.view",
    "school.students.update",
    "school.students.archive",
];

#[sqlx::test(migrations = "../../migrations")]
async fn student_lifecycle_guardians_and_tenant_isolation(db: PgPool) {
    let tenant = seed_tenant(&db, "students-a").await;
    let other = seed_tenant(&db, "students-b").await;
    let admin_user = seed_user(&db, tenant, "admin@students-a.local").await;
    let viewer_user = seed_user(&db, tenant, "viewer@students-a.local").await;
    let outsider_user = seed_user(&db, other, "admin@students-b.local").await;
    let admin = token(tenant, admin_user, ALL_STUDENT_PERMS);
    let outsider = token(other, outsider_user, &["school.students.view"]);
    let viewer = token(tenant, viewer_user, &["school.students.view"]);

    // Unauthenticated and under-privileged callers are refused.
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/students", "", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/students",
        &viewer,
        Some(json!({ "student_id": "S-0", "first_name": "No", "last_name": "Perm" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Create + duplicate identifier conflict.
    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/students",
        &admin,
        Some(json!({
            "student_id": "S-1001", "first_name": "Ada", "last_name": "Lovelace",
            "gender": "female", "guardian_primary_name": "Lord Byron"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["data"]["student_id"], "S-1001");
    let student_id = created["data"]["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/students",
        &admin,
        Some(json!({ "student_id": "S-1001", "first_name": "Dup", "last_name": "Licate" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Empty required fields are validation errors.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/students",
        &admin,
        Some(json!({ "student_id": "S-1002", "first_name": " ", "last_name": "X" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Guardian lifecycle.
    let (status, guardian) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/students/{student_id}/guardians"),
        &admin,
        Some(json!({ "name": "Anne Byron", "relationship": "mother", "is_primary": true })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{guardian}");
    let guardian_id = guardian["data"]["id"].as_str().unwrap().to_string();
    let (status, updated) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/students/{student_id}/guardians/{guardian_id}"),
        &admin,
        Some(json!({ "phone": "9876543210" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["data"]["phone"], "9876543210");

    // Update + archive.
    let (status, updated) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/students/{student_id}"),
        &admin,
        Some(json!({ "medical_alerts": "Penicillin allergy" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["data"]["medical_alerts"], "Penicillin allergy");
    let (status, archived) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/students/{student_id}/archive"),
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(archived["data"]["archived_at"].is_string());

    // Tenant isolation: the other tenant cannot read the student by id.
    let (status, _) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/students/{student_id}"),
        &outsider,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, list) = send(app(db.clone()), "GET", "/api/v1/students", &outsider, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"]["data"].as_array().unwrap().len(), 0);

    // Search finds the student within its own tenant.
    let (status, list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/students?search=Ada",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"]["data"].as_array().unwrap().len(), 1);
}
