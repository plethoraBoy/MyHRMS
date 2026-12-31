//! Database-backed tests for the recruitment API.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_recruitment::api;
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
    api::router(db, jwt_config())
}

fn token(tenant: Uuid, perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        Uuid::new_v4(),
        tenant,
        vec!["hr_manager".into()],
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

async fn seed_company(db: &PgPool, tenant: Uuid) -> Uuid {
    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'ABC', $2)")
        .bind(tenant)
        .bind(format!("ABC-{tenant}"))
        .execute(db)
        .await
        .unwrap();
    sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1,'ABC','IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .unwrap()
}

const ALL: &[&str] = &[
    "recruitment.view",
    "recruitment.manage",
    "recruitment.approve",
];

async fn seed_application(db: &PgPool, tenant: Uuid, admin: &str) -> (Uuid, Uuid) {
    let company = seed_company(db, tenant).await;
    let (status, req) = send(
        app(db.clone()),
        "POST",
        "/api/v1/recruitment/requisitions",
        admin,
        Some(json!({ "company_id": company, "title": "Backend Engineer" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{req}");
    let requisition = req["data"]["id"].as_str().unwrap().to_string();

    let (status, cand) = send(
        app(db.clone()),
        "POST",
        "/api/v1/recruitment/candidates",
        admin,
        Some(json!({ "first_name": "Ada", "last_name": "Lovelace", "email": "ada@example.test" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{cand}");
    let candidate = cand["data"]["id"].as_str().unwrap().to_string();

    let (status, app_row) = send(
        app(db.clone()),
        "POST",
        "/api/v1/recruitment/applications",
        admin,
        Some(json!({ "requisition_id": requisition, "candidate_id": candidate })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{app_row}");
    assert_eq!(app_row["data"]["stage"], "applied");
    (
        Uuid::parse_str(&requisition).unwrap(),
        Uuid::parse_str(app_row["data"]["id"].as_str().unwrap()).unwrap(),
    )
}

#[sqlx::test(migrations = "../../migrations")]
async fn stages_only_move_forward(db: PgPool) {
    let tenant = Uuid::new_v4();
    let admin = token(tenant, ALL);
    let (_, application) = seed_application(&db, tenant, &admin).await;

    let (status, moved) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/recruitment/applications/{application}/stage"),
        &admin,
        Some(json!({ "stage": "interview" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["data"]["stage"], "interview");

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/recruitment/applications/{application}/stage"),
        &admin,
        Some(json!({ "stage": "screening" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "backwards move must be rejected"
    );

    let (status, _) = send(
        app(db),
        "POST",
        &format!("/api/v1/recruitment/applications/{application}/stage"),
        &admin,
        Some(json!({ "stage": "not_a_stage" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test(migrations = "../../migrations")]
async fn offer_requires_approval_then_acceptance_hires(db: PgPool) {
    let tenant = Uuid::new_v4();
    let admin = token(tenant, ALL);
    let manager_only = token(tenant, &["recruitment.view", "recruitment.manage"]);
    let (_, application) = seed_application(&db, tenant, &admin).await;

    let (status, offer) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/recruitment/applications/{application}/offers"),
        &admin,
        Some(json!({ "position_title": "Backend Engineer", "salary_amount": "85000.50" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{offer}");
    let offer_id = offer["data"]["id"].as_str().unwrap().to_string();
    assert_eq!(offer["data"]["salary_amount"], "85000.50");

    let submit = |token: String| {
        let app = app(db.clone());
        let offer_id = offer_id.clone();
        async move {
            send(
                app,
                "POST",
                &format!("/api/v1/recruitment/offers/{offer_id}/status"),
                &token,
                Some(json!({ "status": "pending_approval" })),
            )
            .await
        }
    };
    assert_eq!(submit(admin.clone()).await.0, StatusCode::OK);

    // Approval needs recruitment.approve, which the manager token lacks.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/recruitment/offers/{offer_id}/status"),
        &manager_only,
        Some(json!({ "status": "approved" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/recruitment/offers/{offer_id}/status"),
        &admin,
        Some(json!({ "status": "approved" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Accepting before sending is invalid.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/recruitment/offers/{offer_id}/status"),
        &admin,
        Some(json!({ "status": "accepted" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    for status_value in ["sent", "accepted"] {
        let (status, _) = send(
            app(db.clone()),
            "POST",
            &format!("/api/v1/recruitment/offers/{offer_id}/status"),
            &admin,
            Some(json!({ "status": status_value })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{status_value}");
    }
    let stage: String = sqlx::query_scalar("SELECT stage FROM recruit.applications WHERE id = $1")
        .bind(application)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(stage, "hired", "accepting the offer hires the candidate");
}

#[sqlx::test(migrations = "../../migrations")]
async fn another_tenant_cannot_see_or_use_my_requisition(db: PgPool) {
    let tenant_a = Uuid::new_v4();
    let tenant_b = Uuid::new_v4();
    // seed_application seeds tenant_a itself; tenant_b needs its row so the
    // entitlement engine recognizes it as a real (foreign) tenant.
    let company_b = seed_company(&db, tenant_b).await;
    let admin_a = token(tenant_a, ALL);
    let admin_b = token(tenant_b, ALL);
    let (requisition, _) = seed_application(&db, tenant_a, &admin_a).await;

    let (status, _) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/recruitment/requisitions/{requisition}"),
        &admin_b,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = send(
        app(db.clone()),
        "GET",
        &format!("/api/v1/recruitment/requisitions/{requisition}"),
        &admin_a,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, cand) = send(
        app(db.clone()),
        "POST",
        "/api/v1/recruitment/candidates",
        &admin_b,
        Some(json!({ "first_name": "Eve", "last_name": "Cross", "email": "eve@example.test" })),
    )
    .await;
    let candidate_b = cand["data"]["id"].as_str().unwrap().to_string();
    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/recruitment/applications",
        &admin_b,
        Some(json!({ "requisition_id": requisition, "candidate_id": candidate_b })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "cross-tenant requisition reference rejected: {company_b}"
    );
}
