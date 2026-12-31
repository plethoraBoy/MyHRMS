//! AI usage metering (org.ai_usage), quota enforcement and the
//! attendance-insight / leave-policy-explain endpoints.
//!
//! Quota semantics: every call through the AI gate is counted, including the
//! deterministic endpoints (resume-extract, letter, ...). A monthly_quota of 0
//! means unlimited but calls are still metered. Managing the quota itself
//! (GET/PUT /ai/settings, GET /ai/usage) never consumes it. AI fails closed:
//! a tenant with no settings row is disabled until an admin enables it.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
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
    api::router(db, jwt_config(), "integration-internal-token".into())
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

/// Explicitly enables AI for a tenant. AI fails closed: no settings row
/// means disabled (see the quota-other block, which pins that behaviour).
async fn enable_ai(db: &PgPool, tenant: Uuid) {
    sqlx::query(
        "INSERT INTO org.ai_settings (tenant_id, enabled, provider, model, monthly_quota) \
         VALUES ($1, true, 'none', '', 0) \
         ON CONFLICT (tenant_id) DO UPDATE SET enabled = true",
    )
    .bind(tenant)
    .execute(db)
    .await
    .unwrap();
}

async fn seed_company(db: &PgPool, tenant: Uuid) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) \
         VALUES ($1, 'Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn seed_employee(
    db: &PgPool,
    tenant: Uuid,
    company: Uuid,
    number: &str,
    first_name: &str,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO emp.employees \
             (tenant_id, employee_number, first_name, last_name, joining_date, designation, company_id) \
         VALUES ($1, $2, $3, 'Rao', '2024-01-01', 'Engineer', $4) RETURNING id",
    )
    .bind(tenant)
    .bind(number)
    .bind(first_name)
    .bind(company)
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

async fn resume_extract_call(db: PgPool, token: &str) -> (StatusCode, Value) {
    send(
        app(db),
        "POST",
        "/api/v1/ai/resume-extract",
        token,
        Some(json!({ "text": "Jane Doe\njane@example.com\nRust engineer" })),
    )
    .await
}

fn provider_configured() -> bool {
    std::env::var("AI_API_URL").is_ok_and(|v| !v.trim().is_empty())
}

#[sqlx::test(migrations = "../../migrations")]
async fn ai_quota_is_metered_and_enforced(db: PgPool) {
    let tenant = seed_tenant(&db, "quota-co").await;
    let admin = token(tenant, &["hr_manager"], &["ai.use", "documents.manage"]);

    let (status, body) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/ai/settings",
        &admin,
        Some(json!({ "monthly_quota": 1, "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["usage"]["limit"], 1);

    // First call consumes the only slot.
    let (status, body) = resume_extract_call(db.clone(), &admin).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Deterministic endpoints stay quota-limited: the second call is 429.
    let (status, body) = resume_extract_call(db.clone(), &admin).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
    let message = body["error"]["message"].as_str().unwrap();
    assert!(message.contains("quota"), "unclear message: {message}");

    // The letter endpoint is gated by the same counter.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/letter",
        &admin,
        Some(json!({ "full_name": "Jane Doe", "subject": "Verification" })),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

    // Rejected calls are not counted; the usage endpoint reports the rest.
    let (status, usage) = send(app(db.clone()), "GET", "/api/v1/ai/usage", &admin, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(usage["data"]["used"], 1);
    assert_eq!(usage["data"]["limit"], 1);
    assert_eq!(usage["data"]["remaining"], 0);
    assert_eq!(usage["data"]["unlimited"], false);

    // Usage is per tenant — and a tenant with no settings row is fail-closed
    // disabled: the gated call is refused and nothing is metered.
    let other = seed_tenant(&db, "quota-other").await;
    let other_hr = token(other, &["hr_manager"], &["ai.use"]);
    let (status, _) = resume_extract_call(db.clone(), &other_hr).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, other_usage) =
        send(app(db.clone()), "GET", "/api/v1/ai/usage", &other_hr, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(other_usage["data"]["used"], 0);
    assert_eq!(other_usage["data"]["enabled"], false);

    // Raising the quota re-opens the surface (and never consumes it itself).
    let (status, body) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/ai/settings",
        &admin,
        Some(json!({ "monthly_quota": 2 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["usage"]["limit"], 2);
    let (status, _) = resume_extract_call(db.clone(), &admin).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = resume_extract_call(db.clone(), &admin).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
}

#[sqlx::test(migrations = "../../migrations")]
async fn ai_usage_endpoint_reports_limit_and_remaining(db: PgPool) {
    let tenant = seed_tenant(&db, "usage-co").await;
    let hr = token(tenant, &["hr_manager"], &["ai.use"]);

    // No settings row: disabled (fail closed), nothing used.
    let (status, usage) = send(app(db.clone()), "GET", "/api/v1/ai/usage", &hr, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(usage["data"]["enabled"], false);
    assert_eq!(usage["data"]["used"], 0);
    assert_eq!(usage["data"]["limit"], Value::Null);
    assert_eq!(usage["data"]["remaining"], Value::Null);
    assert_eq!(usage["data"]["unlimited"], true);
    assert!(usage["data"]["period"].as_str().unwrap().len() == 7);

    // ai.use is required.
    let no_ai = token(tenant, &["employee"], &[]);
    let (status, _) = send(app(db.clone()), "GET", "/api/v1/ai/usage", &no_ai, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The quota is set through the existing settings endpoint.
    let admin = token(tenant, &["hr_manager"], &["ai.use", "documents.manage"]);
    let (status, body) = send(
        app(db.clone()),
        "PUT",
        "/api/v1/ai/settings",
        &admin,
        Some(json!({ "monthly_quota": 5, "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["usage"]["limit"], 5);
    assert_eq!(body["data"]["usage"]["remaining"], 5);

    // One metered call moves the counters.
    let (status, _) = resume_extract_call(db.clone(), &hr).await;
    assert_eq!(status, StatusCode::OK);
    let (_, usage) = send(app(db.clone()), "GET", "/api/v1/ai/usage", &hr, None).await;
    assert_eq!(usage["data"]["used"], 1);
    assert_eq!(usage["data"]["limit"], 5);
    assert_eq!(usage["data"]["remaining"], 4);

    // GET /ai/settings carries the same snapshot.
    let (status, settings) = send(app(db.clone()), "GET", "/api/v1/ai/settings", &hr, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(settings["data"]["monthly_quota"], 5);
    assert_eq!(settings["data"]["used_this_month"], 1);
    assert_eq!(settings["data"]["remaining"], 4);
}

#[sqlx::test(migrations = "../../migrations")]
async fn attendance_insight_is_deterministic_and_tenant_scoped(db: PgPool) {
    let tenant = seed_tenant(&db, "att-co").await;
    enable_ai(&db, tenant).await;
    let company = seed_company(&db, tenant).await;
    let asha = seed_employee(&db, tenant, company, "EMP-1", "Asha").await;
    let ravi = seed_employee(&db, tenant, company, "EMP-2", "Ravi").await;
    let records: [(Uuid, &str, &str, Option<i32>); 4] = [
        (asha, "2026-03-02", "present", Some(480)),
        (asha, "2026-03-03", "absent", None),
        (ravi, "2026-03-02", "half_day", Some(240)),
        // Different month: must not leak into the March summary.
        (asha, "2026-04-01", "present", Some(480)),
    ];
    for (employee, date, status, minutes) in records {
        sqlx::query(
            "INSERT INTO att.attendance_records \
                 (tenant_id, employee_id, work_date, status, worked_minutes) \
             VALUES ($1, $2, $3::date, $4, $5)",
        )
        .bind(tenant)
        .bind(employee)
        .bind(date)
        .bind(status)
        .bind(minutes)
        .execute(&db)
        .await
        .unwrap();
    }

    let hr = token(tenant, &["hr_manager"], &["ai.use", "attendance.view"]);
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/attendance-insight",
        &hr,
        Some(json!({ "month": "2026-03" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert_eq!(data["month"], "2026-03");
    assert_eq!(data["totals"]["records"], 3);
    assert_eq!(data["totals"]["employees"], 2);
    assert_eq!(data["totals"]["days_recorded"], 2);
    assert_eq!(data["totals"]["worked_hours"], 12.0);
    let summary = data["summary"].as_str().unwrap();
    assert!(summary.contains("3 record(s)"), "{summary}");
    assert!(summary.contains("present: 1"), "{summary}");
    if !provider_configured() {
        // Deterministic fallback is labelled differently from provider text.
        assert_eq!(data["provider"], "none");
        assert_eq!(data["insight"], Value::Null);
        assert!(data["note"].as_str().unwrap().contains("deterministic"));
    }

    // Tenant isolation: the other tenant sees an empty month.
    let other = seed_tenant(&db, "att-other").await;
    enable_ai(&db, other).await;
    let other_hr = token(other, &["hr_manager"], &["ai.use", "attendance.view"]);
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/attendance-insight",
        &other_hr,
        Some(json!({ "month": "2026-03" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["totals"]["records"], 0);
    assert!(
        body["data"]["summary"]
            .as_str()
            .unwrap()
            .contains("No attendance records")
    );

    // ai.use is required even with the domain permission.
    let no_ai = token(tenant, &["hr_manager"], &["attendance.view"]);
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/attendance-insight",
        &no_ai,
        Some(json!({ "month": "2026-03" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Malformed month is rejected.
    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/ai/attendance-insight",
        &hr,
        Some(json!({ "month": "2026-13" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[sqlx::test(migrations = "../../migrations")]
async fn leave_policy_explain_is_deterministic_and_tenant_scoped(db: PgPool) {
    let tenant = seed_tenant(&db, "leave-co").await;
    enable_ai(&db, tenant).await;
    let company = seed_company(&db, tenant).await;
    let asha = seed_employee(&db, tenant, company, "EMP-1", "Asha").await;
    let sabbatical: Uuid = sqlx::query_scalar(
        "INSERT INTO leave.leave_types \
             (tenant_id, code, name, accrual_per_year, max_days, requires_approval) \
         VALUES ($1, 'sabbatical', 'Sabbatical', 5, 30, true) RETURNING id",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    let annual: Uuid = sqlx::query_scalar(
        "SELECT id FROM leave.leave_types WHERE tenant_id IS NULL AND code = 'annual'",
    )
    .fetch_one(&db)
    .await
    .unwrap();
    for (type_id, days) in [(annual, 12.5), (sabbatical, 30.0)] {
        sqlx::query(
            "INSERT INTO leave.leave_balances \
                 (tenant_id, employee_id, leave_type_id, year, balance_days) \
             VALUES ($1, $2, $3, 2026, $4)",
        )
        .bind(tenant)
        .bind(asha)
        .bind(type_id)
        .bind(days)
        .execute(&db)
        .await
        .unwrap();
    }

    let hr = token(tenant, &["hr_manager"], &["ai.use", "leave.view"]);
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/leave-policy-explain",
        &hr,
        Some(json!({ "year": 2026 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert_eq!(data["year"], 2026);
    assert_eq!(data["provider"], "none");
    let types = data["leave_types"].as_array().unwrap();
    assert!(
        types
            .iter()
            .any(|t| t["name"] == "Sabbatical" && t["scope"] == "tenant")
    );
    assert!(
        types
            .iter()
            .any(|t| t["name"] == "Annual leave" && t["scope"] == "platform")
    );
    let balances = data["balances"].as_array().unwrap();
    assert_eq!(balances.len(), 2);
    assert!(balances.iter().any(|b| b["leave_type"] == "Annual leave"
        && b["total_days"] == 12.5
        && b["employees"] == 1));
    let explanation = data["explanation"].as_str().unwrap();
    assert!(explanation.contains("2026"), "{explanation}");
    assert!(explanation.contains("Annual leave"), "{explanation}");

    // Per-employee explanation is scoped to the tenant's employee.
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/leave-policy-explain",
        &hr,
        Some(json!({ "year": 2026, "employee_id": asha })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["employee"]["id"], asha.to_string());
    assert_eq!(
        body["data"]["employee"]["balances"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    // Other tenant: no balances leak and a foreign employee id is 404.
    let other = seed_tenant(&db, "leave-other").await;
    enable_ai(&db, other).await;
    let other_hr = token(other, &["hr_manager"], &["ai.use", "leave.view"]);
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/leave-policy-explain",
        &other_hr,
        Some(json!({ "year": 2026 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["data"]["balances"].as_array().unwrap().len(), 0);
    assert!(
        body["data"]["explanation"]
            .as_str()
            .unwrap()
            .contains("No leave balances")
    );
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/leave-policy-explain",
        &other_hr,
        Some(json!({ "year": 2026, "employee_id": asha })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // ai.use is required.
    let no_ai = token(tenant, &["employee"], &["leave.view"]);
    let (status, _) = send(
        app(db),
        "POST",
        "/api/v1/ai/leave-policy-explain",
        &no_ai,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
