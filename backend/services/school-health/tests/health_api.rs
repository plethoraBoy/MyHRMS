//! Database-backed tests for the school-health service: health camps,
//! assessment types, complaint categories and OP cases, with authorization
//! and tenant isolation.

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
    hrms_school_health::api::router(db, jwt_config(), "integration-internal-token".into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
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

const HEALTH_PERMS: &[&str] = &[
    "school.health_camps.view",
    "school.health_camps.manage",
    "school.assessments.view",
    "school.assessments.manage",
    "school.complaints.view",
    "school.complaints.manage",
    "school.op_cases.view",
    "school.op_cases.manage",
    "school.health_records.view",
];

#[sqlx::test(migrations = "../../migrations")]
async fn camps_assessment_types_complaints_and_op_cases(db: PgPool) {
    let tenant = seed_tenant(&db, "health-a").await;
    let other = seed_tenant(&db, "health-b").await;
    let admin_user = seed_user(&db, tenant, "admin@health-a.local").await;
    let outsider_user = seed_user(&db, other, "admin@health-b.local").await;
    let admin = token(tenant, admin_user, HEALTH_PERMS);
    let outsider = token(
        other,
        outsider_user,
        &["school.health_camps.view", "school.op_cases.view"],
    );

    // Assessment types: create requires manage, list requires view.
    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/api/v1/health/assessment-types",
        &admin,
        Some(json!({ "name": "General checkup", "code": "GEN" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let (status, list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/health/assessment-types",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        list["data"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["code"] == "GEN")
    );
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/health/assessment-types",
        &outsider,
        Some(json!({ "name": "Nope", "code": "NOPE" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Complaint categories: create + update.
    let (status, category) = send(
        app(db.clone()),
        "POST",
        "/api/v1/health/complaints",
        &admin,
        Some(json!({ "name": "Fever", "code": "FEV" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{category}");
    let category_id = category["data"]["id"].as_str().unwrap().to_string();
    let (status, updated) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/health/complaints/{category_id}"),
        &admin,
        Some(json!({ "description": "Raised temperature" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");

    // Health camp: needs an institution.
    let institution: Uuid = sqlx::query_scalar(
        "INSERT INTO school.institutions (tenant_id, name, code) VALUES ($1, 'Health School', 'HS-1') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let (status, camp) = send(
        app(db.clone()),
        "POST",
        "/api/v1/health/camps",
        &admin,
        Some(json!({
            "institution_id": institution, "name": "Winter camp", "code": "WC-1",
            "camp_date": "2026-12-20"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{camp}");
    let camp_id = camp["data"]["id"].as_str().unwrap().to_string();
    let (status, completed) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/health/camps/{camp_id}/complete"),
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{completed}");
    assert_eq!(completed["data"]["status"], "completed");

    // OP case: needs a student row.
    let student: Uuid = sqlx::query_scalar(
        "INSERT INTO school.students (tenant_id, student_id, first_name, last_name) \
         VALUES ($1, 'S-1', 'Ada', 'Lovelace') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let (status, op_case) = send(
        app(db.clone()),
        "POST",
        "/api/v1/health/op-cases",
        &admin,
        Some(json!({
            "case_number": "OP-1", "student_id_ref": student, "symptoms": "fever"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{op_case}");
    let op_case_id = op_case["data"]["id"].as_str().unwrap().to_string();
    let (status, closed) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/health/op-cases/{op_case_id}/close"),
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{closed}");

    // Isolation: the other tenant lists no camps and cannot read the case.
    let (status, camps) = send(
        app(db.clone()),
        "GET",
        "/api/v1/health/camps",
        &outsider,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(camps["data"]["data"].as_array().unwrap().len(), 0);
    let (status, _) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/health/op-cases/{op_case_id}"),
        &outsider,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
