//! Database-backed tests for privacy execution: erasure anonymizes and
//! disables login, legal hold blocks execution, replay is idempotent,
//! retention prunes only old rows of known data classes (and skips unknown
//! ones), and both flows stay tenant-scoped.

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

fn admin(tenant: Uuid) -> String {
    token(tenant, &["tenant_admin"], &["privacy.manage"])
}

async fn admin_app(db: PgPool, tenant: Uuid) -> (Router, String) {
    (app(db), admin(tenant))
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

async fn create_request(app: &Router, token: &str, body: Value) -> String {
    let (status, created) = send(
        app.clone(),
        "POST",
        "/api/v1/privacy/requests",
        token,
        Some(body),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    created["data"]["id"].as_str().unwrap().to_string()
}

async fn fulfil(app: &Router, token: &str, id: &str) {
    let (status, body) = send(
        app.clone(),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        token,
        Some(serde_json::json!({ "status": "fulfilled" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn execute(app: &Router, token: &str, id: &str) -> (StatusCode, Value) {
    send(
        app.clone(),
        "POST",
        &format!("/api/v1/privacy/requests/{id}/execute"),
        token,
        None,
    )
    .await
}

async fn audit_count(db: &PgPool, tenant: Uuid, action: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = $2",
    )
    .bind(tenant)
    .bind(action)
    .fetch_one(db)
    .await
    .unwrap()
}

struct Subject {
    user: Uuid,
    employee: Uuid,
    refresh_token: Uuid,
}

/// A subject with a login, an employee record, an open refresh session, a
/// connect device and a pending document signature request.
async fn seed_subject(db: &PgPool, tenant: Uuid, email: &str, number: &str) -> Subject {
    let company: Uuid = sqlx::query_scalar(
        "INSERT INTO org.companies (tenant_id, name, country_code) VALUES ($1, 'Co', 'IN') RETURNING id",
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .unwrap();
    let user: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.users \
             (tenant_id, email, full_name, password_hash, status, mfa_secret, sso_subject) \
         VALUES ($1, $2, 'Real Person', 'original-hash', 'active', 'totp-secret', 'idp-subject') \
         RETURNING id",
    )
    .bind(tenant)
    .bind(email)
    .fetch_one(db)
    .await
    .unwrap();
    let employee: Uuid = sqlx::query_scalar(
        "INSERT INTO emp.employees \
             (tenant_id, user_id, employee_number, first_name, middle_name, last_name, \
              date_of_birth, joining_date, designation, company_id) \
         VALUES ($1, $2, $3, 'Asha', 'K', 'Rao', '1990-01-01', '2024-01-01', 'Engineer', $4) \
         RETURNING id",
    )
    .bind(tenant)
    .bind(user)
    .bind(number)
    .bind(company)
    .fetch_one(db)
    .await
    .unwrap();
    let refresh_token: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at) \
         VALUES ($1, $2, now() + interval '1 day') RETURNING id",
    )
    .bind(user)
    .bind(format!("token-hash-{number}"))
    .fetch_one(db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO connect.devices (tenant_id, user_id, public_key_jwk, fingerprint) \
         VALUES ($1, $2, '{}'::jsonb, 'fingerprint')",
    )
    .bind(tenant)
    .bind(user)
    .execute(db)
    .await
    .unwrap();
    let document: Uuid = sqlx::query_scalar(
        "INSERT INTO org.documents (tenant_id, name, mime_type, size_bytes, created_by_user_id) \
         VALUES ($1, 'Contract', 'text/plain', 10, $2) RETURNING id",
    )
    .bind(tenant)
    .bind(user)
    .fetch_one(db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO org.document_signature_requests \
             (tenant_id, document_id, requested_from_user_id, requested_by_user_id) \
         VALUES ($1, $2, $3, $3)",
    )
    .bind(tenant)
    .bind(document)
    .bind(user)
    .execute(db)
    .await
    .unwrap();
    Subject {
        user,
        employee,
        refresh_token,
    }
}

#[sqlx::test(migrations = "../../migrations")]
async fn erasure_anonymizes_subject_and_is_idempotent(db: PgPool) {
    let tenant = seed_tenant(&db, "exec-erasure").await;
    let subject = seed_subject(&db, tenant, "asha@example.com", "E-100").await;
    let (org_app, admin) = admin_app(db.clone(), tenant).await;

    let id = create_request(
        &org_app,
        &admin,
        serde_json::json!({
            "request_type": "erasure",
            "subject_user_id": subject.user,
            "details": { "reason": "data subject request" },
        }),
    )
    .await;
    fulfil(&org_app, &admin, &id).await;

    let (status, executed) = execute(&org_app, &admin, &id).await;
    assert_eq!(status, StatusCode::OK, "{executed}");
    assert!(executed["data"]["executed_at"].is_string());
    let note = executed["data"]["execution_note"].as_str().unwrap();
    assert!(note.contains("anonymized"), "{note}");
    let targets = executed["data"]["erasure_targets"].as_array().unwrap();
    for expected in [
        "emp.employees",
        "auth.users",
        "auth.refresh_tokens",
        "connect.devices",
        "org.document_signature_requests",
    ] {
        assert!(
            targets.iter().any(|target| target["target"] == expected),
            "missing target {expected}: {targets:?}"
        );
    }

    // Employee PII is replaced in place; the row survives.
    let (first, middle, last, dob): (String, Option<String>, String, Option<chrono::NaiveDate>) =
        sqlx::query_as(
            "SELECT first_name, middle_name, last_name, date_of_birth \
             FROM emp.employees WHERE id = $1",
        )
        .bind(subject.employee)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(first, "Erased");
    assert_eq!(middle.as_deref(), Some("Erased"));
    assert_eq!(last, "Erased");
    assert!(dob.is_none());

    // The login is anonymized and disabled.
    let (email, full_name, status, password_hash, mfa, sso): (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    ) = sqlx::query_as(
        "SELECT email, full_name, status, password_hash, mfa_secret, sso_subject \
         FROM auth.users WHERE id = $1",
    )
    .bind(subject.user)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(email, format!("erased-{}@invalid", subject.user));
    assert_eq!(full_name, "Erased User");
    assert_eq!(status, "suspended");
    assert_ne!(password_hash, "original-hash");
    assert!(mfa.is_none());
    assert!(sso.is_none());

    // Open sessions and document workflow are cancelled, not deleted.
    let revoked: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT revoked_at FROM auth.refresh_tokens WHERE id = $1")
            .bind(subject.refresh_token)
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(revoked.is_some());
    let device: String =
        sqlx::query_scalar("SELECT status FROM connect.devices WHERE user_id = $1")
            .bind(subject.user)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(device, "revoked");
    let signature: String = sqlx::query_scalar(
        "SELECT status FROM org.document_signature_requests WHERE requested_from_user_id = $1",
    )
    .bind(subject.user)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(signature, "declined");

    // Replay: the stored outcome comes back, with no second mutation or audit.
    let (status, replayed) = execute(&org_app, &admin, &id).await;
    assert_eq!(status, StatusCode::OK, "{replayed}");
    assert_eq!(
        replayed["data"]["executed_at"],
        executed["data"]["executed_at"]
    );
    assert_eq!(
        replayed["data"]["erasure_targets"],
        executed["data"]["erasure_targets"]
    );
    assert_eq!(
        audit_count(&db, tenant, "privacy.request_executed").await,
        1
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn execution_requires_fulfilled_and_no_legal_hold(db: PgPool) {
    let tenant = seed_tenant(&db, "exec-guards").await;
    let other = seed_tenant(&db, "exec-guards-other").await;
    let (org_app, admin) = admin_app(db.clone(), tenant).await;

    let id = create_request(
        &org_app,
        &admin,
        serde_json::json!({ "request_type": "erasure", "subject_email": "hold@example.com" }),
    )
    .await;

    // Only a fulfilled request can be executed.
    let (status, body) = execute(&org_app, &admin, &id).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");

    fulfil(&org_app, &admin, &id).await;

    // A legal hold placed after fulfilment still blocks execution.
    let (status, held) = send(
        org_app.clone(),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin,
        Some(serde_json::json!({ "legal_hold": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{held}");
    let (status, body) = execute(&org_app, &admin, &id).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert!(
        body["error"]["message"]
            .as_str()
            .unwrap()
            .contains("legal hold")
    );

    // Another tenant cannot execute it at all.
    let (other_app, other_admin) = admin_app(db.clone(), other).await;
    let (status, _) = execute(&other_app, &other_admin, &id).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Releasing the hold unblocks execution.
    let (status, _) = send(
        org_app.clone(),
        "PATCH",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin,
        Some(serde_json::json!({ "legal_hold": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, executed) = execute(&org_app, &admin, &id).await;
    assert_eq!(status, StatusCode::OK, "{executed}");

    // Unknown request ids are a 404.
    let (status, _) = execute(&org_app, &admin, &Uuid::new_v4().to_string()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn retention_prunes_only_old_rows_and_skips_unknown_classes(db: PgPool) {
    let tenant = seed_tenant(&db, "retention-run").await;
    let (org_app, admin) = admin_app(db.clone(), tenant).await;

    // One old and one fresh row in each supported data class.
    for action in ["test.old", "test.fresh"] {
        let days: i32 = if action == "test.old" { 100 } else { 1 };
        sqlx::query(
            "INSERT INTO shared.audit_logs (tenant_id, action, entity_type, created_at) \
             VALUES ($1, $2, 'test', now() - make_interval(days => $3))",
        )
        .bind(tenant)
        .bind(action)
        .bind(days)
        .execute(&db)
        .await
        .unwrap();
    }
    for days in [100, 1] {
        sqlx::query(
            "INSERT INTO notify.notifications \
                 (tenant_id, recipient_id, category, title, body, created_at) \
             VALUES ($1, $2, 'test', 't', 'b', now() - make_interval(days => $3))",
        )
        .bind(tenant)
        .bind(Uuid::new_v4())
        .bind(days)
        .execute(&db)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO notify.dead_letters \
                 (event_id, event_type, error, payload, tenant_id, created_at) \
             VALUES ($1, 'test.event', 'boom', '{}'::jsonb, $2, now() - make_interval(days => $3))",
        )
        .bind(Uuid::new_v4())
        .bind(tenant)
        .bind(days)
        .execute(&db)
        .await
        .unwrap();
    }

    for (data_class, days) in [
        ("audit_logs", 30),
        ("notifications", 30),
        ("dead_letters", 30),
        // Not a data class this service defines a handler for.
        ("payroll_history", 30),
    ] {
        let (status, body) = send(
            org_app.clone(),
            "PUT",
            "/api/v1/privacy/retention-policies",
            &admin,
            Some(serde_json::json!({ "data_class": data_class, "retain_days": days })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    let (status, first) = send(
        org_app.clone(),
        "POST",
        "/api/v1/privacy/retention/run",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{first}");
    let runs = first["data"].as_array().unwrap();
    assert_eq!(runs.len(), 4);
    for data_class in ["audit_logs", "notifications", "dead_letters"] {
        let run = runs
            .iter()
            .find(|run| run["data_class"] == data_class)
            .unwrap();
        assert_eq!(run["status"], "succeeded", "{run}");
        assert_eq!(run["rows_affected"], 1, "{run}");
    }
    let unknown = runs
        .iter()
        .find(|run| run["data_class"] == "payroll_history")
        .unwrap();
    assert_eq!(unknown["status"], "skipped", "{unknown}");
    assert!(
        unknown["error"]
            .as_str()
            .unwrap()
            .contains("unknown data class")
    );

    // Only the old rows are gone; fresh rows and other classes' rows remain.
    let old_audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = 'test.old'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(old_audits, 0);
    let fresh_audits: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = 'test.fresh'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(fresh_audits, 1);
    for (table, expected) in [
        ("notify.notifications", 1i64),
        ("notify.dead_letters", 1i64),
    ] {
        let remaining: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT count(*) FROM {table} WHERE tenant_id = $1"
        )))
        .bind(tenant)
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(remaining, expected, "{table}");
    }

    // Replay: same ledger outcome, no second delete, no second audit row.
    let (status, replay) = send(
        org_app.clone(),
        "POST",
        "/api/v1/privacy/retention/run",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{replay}");
    let replay_runs = replay["data"].as_array().unwrap();
    assert_eq!(replay_runs.len(), 4);
    for run in replay_runs {
        if run["data_class"] != "payroll_history" {
            assert_eq!(run["rows_affected"], 1, "{run}");
        }
    }
    let ledger: i64 =
        sqlx::query_scalar("SELECT count(*) FROM shared.retention_runs WHERE tenant_id = $1")
            .bind(tenant)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(ledger, 4);
    assert_eq!(audit_count(&db, tenant, "privacy.retention_run").await, 4);
}

#[sqlx::test(migrations = "../../migrations")]
async fn execution_and_retention_are_tenant_isolated(db: PgPool) {
    let tenant_a = seed_tenant(&db, "iso-a").await;
    let tenant_b = seed_tenant(&db, "iso-b").await;
    let subject_a = seed_subject(&db, tenant_a, "a@example.com", "A-1").await;
    let subject_b = seed_subject(&db, tenant_b, "b@example.com", "B-1").await;
    let (app_a, admin_a) = admin_app(db.clone(), tenant_a).await;
    let (app_b, admin_b) = admin_app(db.clone(), tenant_b).await;

    // Retention: identical old rows in both tenants, policy in both; A's run
    // must not touch B's data.
    for tenant in [tenant_a, tenant_b] {
        sqlx::query(
            "INSERT INTO shared.audit_logs (tenant_id, action, entity_type, created_at) \
             VALUES ($1, 'iso.old', 'test', now() - interval '100 days')",
        )
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    }
    for (org_app, admin) in [(&app_a, &admin_a), (&app_b, &admin_b)] {
        let (status, _) = send(
            org_app.clone(),
            "PUT",
            "/api/v1/privacy/retention-policies",
            admin,
            Some(serde_json::json!({ "data_class": "audit_logs", "retain_days": 30 })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
    let (status, _) = send(
        app_a.clone(),
        "POST",
        "/api/v1/privacy/retention/run",
        &admin_a,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for (tenant, expected) in [(tenant_a, 0i64), (tenant_b, 1i64)] {
        let rows: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM shared.audit_logs WHERE tenant_id = $1 AND action = 'iso.old'",
        )
        .bind(tenant)
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(rows, expected, "tenant {tenant}");
    }

    // Erasure: executing A's request leaves B's subject untouched.
    let id = create_request(
        &app_a,
        &admin_a,
        serde_json::json!({ "request_type": "erasure", "subject_user_id": subject_a.user }),
    )
    .await;
    fulfil(&app_a, &admin_a, &id).await;
    let (status, _) = execute(&app_a, &admin_a, &id).await;
    assert_eq!(status, StatusCode::OK);
    let email_a: String = sqlx::query_scalar("SELECT email FROM auth.users WHERE id = $1")
        .bind(subject_a.user)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(email_a.starts_with("erased-"));
    let (email_b, name_b): (String, String) =
        sqlx::query_as("SELECT email, full_name FROM auth.users WHERE id = $1")
            .bind(subject_b.user)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(email_b, "b@example.com");
    assert_eq!(name_b, "Real Person");
    let first_b: String = sqlx::query_scalar("SELECT first_name FROM emp.employees WHERE id = $1")
        .bind(subject_b.employee)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(first_b, "Asha");

    // Tenant B cannot read or execute tenant A's request.
    let (status, _) = send(
        app_b.clone(),
        "GET",
        &format!("/api/v1/privacy/requests/{id}"),
        &admin_b,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = execute(&app_b, &admin_b, &id).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../migrations")]
async fn execute_and_retention_run_require_privacy_manage(db: PgPool) {
    let tenant = seed_tenant(&db, "exec-perms").await;
    let employee = token(tenant, &["employee"], &["employee.view"]);
    for path in [
        format!("/api/v1/privacy/requests/{}/execute", Uuid::new_v4()),
        "/api/v1/privacy/retention/run".to_string(),
    ] {
        let (status, _) = send(app(db.clone()), "POST", &path, &employee, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "POST {path}");
    }

    // An admin with no configured policies gets an empty, successful run.
    let (org_app, admin) = admin_app(db.clone(), tenant).await;
    let (status, body) = send(
        org_app,
        "POST",
        "/api/v1/privacy/retention/run",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"].as_array().unwrap().len(), 0);
}

#[sqlx::test(migrations = "../../migrations")]
async fn access_export_and_correction_record_notes_only(db: PgPool) {
    let tenant = seed_tenant(&db, "exec-notes").await;
    let (org_app, admin) = admin_app(db.clone(), tenant).await;

    for (request_type, needle) in [
        ("access", "export"),
        ("export", "export"),
        ("correction", "correction"),
    ] {
        let id = create_request(
            &org_app,
            &admin,
            serde_json::json!({
                "request_type": request_type,
                "subject_email": "note@example.com",
            }),
        )
        .await;
        fulfil(&org_app, &admin, &id).await;
        let (status, body) = execute(&org_app, &admin, &id).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let note = body["data"]["execution_note"].as_str().unwrap();
        assert!(note.contains(needle), "{request_type}: {note}");
        assert_eq!(body["data"]["erasure_targets"], serde_json::json!([]));
        assert!(body["data"]["executed_at"].is_string());
    }
    assert_eq!(
        audit_count(&db, tenant, "privacy.request_executed").await,
        3
    );
}
