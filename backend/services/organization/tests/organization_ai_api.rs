//! Database-backed API tests for the AI endpoints served by the organization
//! deployable (policy assistant gates, module/feature entitlement).
//! Split out of the documents tests when the documents module moved to
//! work-management.

use std::time::Duration;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_organization::api;
use hrms_security::{JwtConfig, issue};
use serde_json::Value;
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

/// Explicitly enables AI for a tenant. AI now fails closed: a tenant with no
/// settings row is disabled until an administrator enables it.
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

/// The module entitlement decision is cached for 5 s per tenant/module.
async fn entitlement_cache_expires() {
    tokio::time::sleep(Duration::from_secs(6)).await;
}

#[sqlx::test(migrations = "../../migrations")]
async fn ai_policy_gates_are_tenant_scoped(db: PgPool) {
    let tenant = seed_tenant(&db, "ai-co").await;
    let author = Uuid::new_v4();
    let policy_text = "Employees receive 24 days of annual leave.";
    sqlx::query(
        "INSERT INTO org.documents \
         (tenant_id, name, category, mime_type, size_bytes, text_content, created_by_user_id) \
         VALUES ($1, 'Leave Policy', 'policy', 'text/plain', $2, $3, $4)",
    )
    .bind(tenant)
    .bind(policy_text.len() as i64)
    .bind(policy_text)
    .bind(author)
    .execute(&db)
    .await
    .unwrap();

    let hr = token(tenant, &["hr_manager"], &["ai.use"]);
    let no_ai = token(tenant, &["hr_manager"], &[]);

    // Fail closed: no settings row means AI is disabled for the tenant, even
    // for a caller holding ai.use.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &hr,
        Some(serde_json::json!({ "question": "how much annual leave?" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    enable_ai(&db, tenant).await;

    // Without ai.use -> 403.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &no_ai,
        Some(serde_json::json!({ "question": "how much annual leave?" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // With it -> excerpt retrieval over the tenant's own policy documents,
    // and an audit row is written.
    let (status, answer) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &hr,
        Some(serde_json::json!({ "question": "how many days of annual leave do employees get?" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let excerpts = answer["data"]["excerpts"].as_array().unwrap();
    assert_eq!(excerpts.len(), 1);
    assert!(excerpts[0]["excerpt"].as_str().unwrap().contains("24 days"));

    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = 'ai.policy_ask'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(audit_count, 1);

    // Cross-tenant: another tenant's token gets no excerpts.
    let other = seed_tenant(&db, "ai-other").await;
    enable_ai(&db, other).await;
    let other_hr = token(other, &["hr_manager"], &["ai.use"]);
    let (status, other_answer) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/policy-ask",
        &other_hr,
        Some(serde_json::json!({ "question": "how many days of annual leave do employees get?" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        other_answer["data"]["excerpts"].as_array().unwrap().len(),
        0
    );

    // Resume extraction is deterministic and permission-gated.
    let (status, extracted) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/resume-extract",
        &hr,
        Some(serde_json::json!({
            "text": "Jane Doe\njane@example.com 9876543210\nRust and PostgreSQL engineer"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(extracted["data"]["email"], "jane@example.com");
    assert_eq!(extracted["data"]["phone"], "9876543210");
    assert!(
        extracted["data"]["skills_found"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s == "rust")
    );

    // Letters are drafts that always require human review.
    let (status, letter) = send(
        app(db.clone()),
        "POST",
        "/api/v1/ai/letter",
        &hr,
        Some(serde_json::json!({
            "full_name": "Jane Doe",
            "subject": "Employment verification",
            "template_type": "employment_verification"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(letter["data"]["requires_review"], true);
    assert_eq!(letter["data"]["status"], "draft");
}

#[sqlx::test(migrations = "../../migrations")]
async fn ai_module_and_feature_entitlement_gates(db: PgPool) {
    let tenant = seed_tenant(&db, "ai-ent").await;
    enable_ai(&db, tenant).await;
    sqlx::query(
        "INSERT INTO shared.tenant_subscription_plans (tenant_id, plan, status, limits) \
         VALUES ($1, 'standard', 'active', '{}')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    // Explicit platform assignment for the AI module (not in the standard plan).
    sqlx::query(
        "INSERT INTO shared.tenant_module_assignments (tenant_id, module_code, enabled, source) \
         VALUES ($1, 'ai_assistant', true, 'explicit')",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();

    let hr = token(tenant, &["hr_manager"], &["ai.use"]);
    let letter = |db: PgPool| {
        let hr = hr.clone();
        async move {
            send(
                app(db),
                "POST",
                "/api/v1/ai/letter",
                &hr,
                Some(serde_json::json!({ "full_name": "Ada", "subject": "Verification" })),
            )
            .await
        }
    };
    assert_eq!(letter(db.clone()).await.0, StatusCode::OK);

    // Feature override disables AI even though the module is assigned.
    sqlx::query(
        "INSERT INTO shared.tenant_features (tenant_id, feature_code, enabled) \
         VALUES ($1, 'ai.assistant', false)",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    entitlement_cache_expires().await;
    assert_eq!(
        letter(db.clone()).await.0,
        StatusCode::FORBIDDEN,
        "feature override wins"
    );
    sqlx::query(
        "DELETE FROM shared.tenant_features WHERE tenant_id = $1 AND feature_code = 'ai.assistant'",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    entitlement_cache_expires().await;
    assert_eq!(letter(db.clone()).await.0, StatusCode::OK);

    // Unknown tenant routes fail closed (403), not silently bypassed (404/200).
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/api/v1/notamodule/things",
        &hr,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Suspended subscription denies a plan-based module. An explicit tenant
    // assignment intentionally overrides plan inclusion, so remove it first.
    sqlx::query(
        "DELETE FROM shared.tenant_module_assignments WHERE tenant_id = $1 AND module_code = 'ai_assistant'",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE shared.tenant_subscription_plans SET status = 'suspended' WHERE tenant_id = $1",
    )
    .bind(tenant)
    .execute(&db)
    .await
    .unwrap();
    entitlement_cache_expires().await;
    assert_eq!(
        letter(db.clone()).await.0,
        StatusCode::FORBIDDEN,
        "suspended subscription denies"
    );
}
