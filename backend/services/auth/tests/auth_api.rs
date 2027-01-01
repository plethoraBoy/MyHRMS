//! Database-backed API tests for the auth service.
//! Requires DATABASE_URL (see backend/.env.example); #[sqlx::test] creates an
//! isolated database per test and applies backend/migrations.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_auth::api;
use hrms_security::{JwtConfig, hash_password, issue};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const PASSWORD: &str = "correct-password-123";
const INTERNAL_TOKEN: &str = "integration-internal-token";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    api::router(db, jwt_config(), INTERNAL_TOKEN.into()).layer(axum::Extension(pools))
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

/// Sets the tenant-admin mandatory-MFA policy exactly as the platform
/// settings API would (`security.require_mfa_tenant_admins`).
async fn set_tenant_admin_mfa_policy(db: &PgPool, value: &str) {
    sqlx::query(
        "INSERT INTO shared.platform_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(hrms_auth::policy::REQUIRE_MFA_TENANT_ADMINS_KEY)
    .bind(value)
    .execute(db)
    .await
    .unwrap();
}

/// Sets the platform-wide mandatory-MFA policy exactly as the platform
/// settings API would (`security.require_mfa_platform_admins`).
async fn set_mfa_policy(db: &PgPool, value: &str) {
    sqlx::query(
        "INSERT INTO shared.platform_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(hrms_auth::policy::REQUIRE_MFA_PLATFORM_ADMINS_KEY)
    .bind(value)
    .execute(db)
    .await
    .unwrap();
}

async fn seed_user(db: &PgPool, tenant: Uuid, email: &str, roles: &[&str]) -> Uuid {
    let hash = hash_password(PASSWORD).unwrap();
    let user: Uuid = sqlx::query_scalar(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id",
    )
    .bind(tenant)
    .bind(email)
    .bind("Test User")
    .bind(hash)
    .fetch_one(db)
    .await
    .unwrap();
    for role in roles {
        sqlx::query(
            "INSERT INTO auth.user_roles (user_id, role_id)
             SELECT $1, id FROM auth.roles WHERE name = $2 AND tenant_id IS NULL",
        )
        .bind(user)
        .bind(role)
        .execute(db)
        .await
        .unwrap();
    }
    user
}

async fn mfa_is_enabled(db: &PgPool, user: Uuid) -> bool {
    sqlx::query_scalar("SELECT mfa_enabled FROM auth.users WHERE id = $1")
        .bind(user)
        .fetch_one(db)
        .await
        .unwrap()
}

async fn post_json(app: Router, uri: &str, body: Value) -> (StatusCode, Value) {
    send_json(app, "POST", uri, None, Some(body)).await
}

async fn send_json(
    app: Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    let response = app
        .oneshot(
            builder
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

fn login_body(tenant: &str, email: &str, password: &str) -> Value {
    serde_json::json!({ "tenant_slug": tenant, "email": email, "password": password })
}

#[sqlx::test(migrations = "../../migrations")]
async fn login_returns_token_with_role_permissions(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    seed_user(&db, tenant, "employee@ABC.test", &["employee"]).await;

    let (status, body) = post_json(
        app(db),
        "/api/v1/auth/login",
        login_body("ABC", "employee@ABC.test", PASSWORD),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert!(!data["access_token"].as_str().unwrap().is_empty());
    assert_eq!(data["tenant_id"].as_str().unwrap(), tenant.to_string());
    assert!(
        data["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p == "leave.apply")
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn five_failures_lock_the_account_even_for_the_right_password(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    seed_user(&db, tenant, "locked@ABC.test", &["employee"]).await;

    for _ in 0..5 {
        let (status, _) = post_json(
            app(db.clone()),
            "/api/v1/auth/login",
            login_body("ABC", "locked@ABC.test", "wrong"),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }
    let (status, body) = post_json(
        app(db),
        "/api/v1/auth/login",
        login_body("ABC", "locked@ABC.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["error"]["code"], "ACCOUNT_LOCKED");
}

#[sqlx::test(migrations = "../../migrations")]
async fn unknown_email_and_wrong_password_are_indistinguishable(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    seed_user(&db, tenant, "real@ABC.test", &["employee"]).await;

    let (s1, b1) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ABC", "real@ABC.test", "wrong"),
    )
    .await;
    let (s2, b2) = post_json(
        app(db),
        "/api/v1/auth/login",
        login_body("ABC", "ghost@ABC.test", "wrong"),
    )
    .await;
    assert_eq!(s1, StatusCode::UNAUTHORIZED);
    assert_eq!(s1, s2);
    assert_eq!(b1, b2);
}

#[sqlx::test(migrations = "../../migrations")]
async fn audit_requires_permission_and_never_crosses_tenants(db: PgPool) {
    let tenant_a = seed_tenant(&db, "alpha").await;
    let tenant_b = seed_tenant(&db, "beta").await;
    for tenant in [tenant_a, tenant_b] {
        sqlx::query(
            "INSERT INTO shared.audit_logs (tenant_id, action, entity_type, entity_id)
             VALUES ($1, 'login.success', 'user', gen_random_uuid())",
        )
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    }
    let auditor = seed_user(&db, tenant_a, "auditor@alpha.test", &["auditor"]).await;
    let employee = seed_user(&db, tenant_a, "employee@alpha.test", &["employee"]).await;
    let cfg = jwt_config();

    let auditor_token = issue(
        &cfg,
        auditor,
        tenant_a,
        vec!["auditor".into()],
        vec!["audit.view".into()],
        0,
        900,
    )
    .unwrap();
    let employee_token = issue(
        &cfg,
        employee,
        tenant_a,
        vec!["employee".into()],
        vec![],
        0,
        900,
    )
    .unwrap();

    let get = |token: String| {
        let app = app(db.clone());
        async move {
            app.oneshot(
                Request::builder()
                    .uri("/api/v1/auth/audit?page=1&per_page=50")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
        }
    };

    let forbidden = get(employee_token).await;
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);

    let allowed = get(auditor_token).await;
    assert_eq!(allowed.status(), StatusCode::OK);
    let bytes = to_bytes(allowed.into_body(), usize::MAX).await.unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        body["data"].as_array().unwrap().len(),
        1,
        "only tenant alpha rows: {body}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn mfa_login_accepts_password_or_authenticator_code_and_consumes_recovery_codes(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    let user = seed_user(&db, tenant, "mfa@ABC.test", &["employee"]).await;
    let token = issue(
        &jwt_config(),
        user,
        tenant,
        vec!["employee".into()],
        vec![],
        0,
        900,
    )
    .unwrap();

    let (status, enrolled) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/enroll",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{enrolled}");
    let secret = enrolled["data"]["secret"].as_str().unwrap().to_string();
    let recovery = enrolled["data"]["recovery_codes"][0]
        .as_str()
        .unwrap()
        .to_string();

    let code = hrms_auth::mfa::current_code(&secret, "mfa@ABC.test").unwrap();
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/activate",
        Some(&token),
        Some(serde_json::json!({ "code": code })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Password alone is rejected once MFA is enabled.
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ABC", "mfa@ABC.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    assert_eq!(body["error"]["code"], "MFA_REQUIRED");

    // Wrong MFA code is rejected (password is still required).
    let mut wrong = login_body("ABC", "mfa@ABC.test", PASSWORD);
    wrong["totp_code"] = "000000".into();
    let (status, _) = post_json(app(db.clone()), "/api/v1/auth/login", wrong).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Correct password + authenticator code succeeds.
    let mut with_code = login_body("ABC", "mfa@ABC.test", PASSWORD);
    with_code["totp_code"] = hrms_auth::mfa::current_code(&secret, "mfa@ABC.test")
        .unwrap()
        .into();
    let (status, body) = post_json(app(db.clone()), "/api/v1/auth/login", with_code).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // A recovery code works exactly once (with password).
    let mut recovery_login = login_body("ABC", "mfa@ABC.test", PASSWORD);
    recovery_login["totp_code"] = recovery.clone().into();
    let (status, _) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        recovery_login.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = post_json(app(db), "/api/v1/auth/login", recovery_login).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../migrations")]
async fn mfa_disable_accepts_current_totp_or_password(db: PgPool) {
    let tenant = seed_tenant(&db, "MFAOFF").await;
    let user = seed_user(&db, tenant, "off@mfaoff.test", &["employee"]).await;
    let token = issue(
        &jwt_config(),
        user,
        tenant,
        vec!["employee".into()],
        vec![],
        0,
        900,
    )
    .unwrap();

    // Enroll and activate an authenticator.
    let (status, enrolled) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/enroll",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{enrolled}");
    let secret = enrolled["data"]["secret"].as_str().unwrap().to_string();
    let code = hrms_auth::mfa::current_code(&secret, "off@mfaoff.test").unwrap();
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/activate",
        Some(&token),
        Some(serde_json::json!({ "code": code })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(mfa_is_enabled(&db, user).await);

    // No confirmation factor at all is a validation error.
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/disable",
        Some(&token),
        Some(serde_json::json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // A wrong code is rejected and MFA stays enabled.
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/disable",
        Some(&token),
        Some(serde_json::json!({ "code": "000000" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(mfa_is_enabled(&db, user).await);

    // A current TOTP code disables MFA without the password.
    let code = hrms_auth::mfa::current_code(&secret, "off@mfaoff.test").unwrap();
    let (status, body) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/disable",
        Some(&token),
        Some(serde_json::json!({ "code": code })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert!(!mfa_is_enabled(&db, user).await);

    // Re-enroll to cover the password confirmation path as well.
    let (status, enrolled) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/enroll",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{enrolled}");
    let secret = enrolled["data"]["secret"].as_str().unwrap().to_string();
    let code = hrms_auth::mfa::current_code(&secret, "off@mfaoff.test").unwrap();
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/activate",
        Some(&token),
        Some(serde_json::json!({ "code": code })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, body) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/disable",
        Some(&token),
        Some(serde_json::json!({ "password": PASSWORD })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert!(!mfa_is_enabled(&db, user).await);
}

#[sqlx::test(migrations = "../../migrations")]
async fn platform_mfa_policy_off_keeps_normal_login(db: PgPool) {
    let tenant = seed_tenant(&db, "platform").await;
    seed_user(&db, tenant, "admin@platform.test", &["super_admin"]).await;
    set_mfa_policy(&db, "false").await;

    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("platform", "admin@platform.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body["data"]["access_token"]
            .as_str()
            .is_some_and(|token| !token.is_empty())
    );
    assert!(body["data"]["mfa_setup_required"].is_null(), "{body}");

    // The policy is scoped to the platform tenant: with it on, an ordinary
    // tenant user still logs in normally.
    let other = seed_tenant(&db, "ABC").await;
    seed_user(&db, other, "employee@ABC.test", &["employee"]).await;
    set_mfa_policy(&db, "true").await;
    let (status, body) = post_json(
        app(db),
        "/api/v1/auth/login",
        login_body("ABC", "employee@ABC.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body["data"]["access_token"]
            .as_str()
            .is_some_and(|token| !token.is_empty())
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn tenant_admin_mfa_policy_restricts_admin_login_until_enrolled(db: PgPool) {
    let tenant = seed_tenant(&db, "ACME").await;
    seed_user(&db, tenant, "admin@acme.test", &["tenant_admin"]).await;
    seed_user(&db, tenant, "employee@acme.test", &["employee"]).await;
    set_tenant_admin_mfa_policy(&db, "true").await;

    // Tenant administrator without MFA: setup token only, no session.
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ACME", "admin@acme.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["mfa_setup_required"], true, "{body}");
    assert!(body["data"]["access_token"].is_null(), "{body}");
    assert!(body["data"]["refresh_token"].is_null(), "{body}");
    let setup = body["data"]["mfa_setup_token"]
        .as_str()
        .unwrap()
        .to_string();
    let (status, _) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/me",
        Some(&setup),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Ordinary employees are unaffected by the tenant-admin policy.
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ACME", "employee@acme.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body["data"]["access_token"]
            .as_str()
            .is_some_and(|token| !token.is_empty()),
        "{body}"
    );

    // With the policy off again, the administrator logs in normally.
    set_tenant_admin_mfa_policy(&db, "false").await;
    let (status, body) = post_json(
        app(db),
        "/api/v1/auth/login",
        login_body("ACME", "admin@acme.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body["data"]["access_token"]
            .as_str()
            .is_some_and(|token| !token.is_empty()),
        "{body}"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn platform_mfa_policy_restricts_login_until_mfa_is_enrolled(db: PgPool) {
    let tenant = seed_tenant(&db, "platform").await;
    let admin = seed_user(&db, tenant, "admin@platform.test", &["super_admin"]).await;
    set_mfa_policy(&db, "true").await;

    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("platform", "admin@platform.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["mfa_setup_required"], true, "{body}");
    assert!(
        body["data"]["access_token"].is_null(),
        "no session token may be issued: {body}"
    );
    assert!(
        body["data"]["refresh_token"].is_null(),
        "no refresh token may be issued: {body}"
    );
    let setup = body["data"]["mfa_setup_token"]
        .as_str()
        .unwrap()
        .to_string();

    // The setup token is not a session: protected endpoints reject it.
    for (method, uri) in [
        ("GET", "/api/v1/auth/me"),
        ("GET", "/api/v1/auth/access/users"),
        ("POST", "/api/v1/auth/mfa/disable"),
    ] {
        let (status, _) = send_json(
            app(db.clone()),
            method,
            uri,
            Some(&setup),
            (method == "POST").then(|| serde_json::json!({ "password": PASSWORD })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");
    }

    // Enrollment stays reachable with it, and needs no second factor.
    let (status, enrolled) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/enroll",
        Some(&setup),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{enrolled}");
    let secret = enrolled["data"]["secret"].as_str().unwrap().to_string();
    let code = hrms_auth::mfa::current_code(&secret, "admin@platform.test").unwrap();
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/mfa/activate",
        Some(&setup),
        Some(serde_json::json!({ "code": code })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // The platform admin list reports the MFA status.
    let admin_token = token_for(tenant, admin, &["super_admin"], &["auth.access.manage"]);
    let (status, users) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/access/users",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{users}");
    let row = users["data"]["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["email"] == "admin@platform.test")
        .unwrap();
    assert_eq!(row["mfa_enabled"].as_bool(), Some(true), "{users}");

    // Once enrolled, the normal second-factor challenge applies.
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("platform", "admin@platform.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "MFA_REQUIRED");

    let mut good = login_body("platform", "admin@platform.test", PASSWORD);
    good["totp_code"] = hrms_auth::mfa::current_code(&secret, "admin@platform.test")
        .unwrap()
        .into();
    let (status, body) = post_json(app(db), "/api/v1/auth/login", good).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body["data"]["access_token"]
            .as_str()
            .is_some_and(|token| !token.is_empty())
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn platform_mfa_policy_keeps_the_challenge_for_enrolled_admins(db: PgPool) {
    let tenant = seed_tenant(&db, "platform").await;
    let admin = seed_user(&db, tenant, "admin@platform.test", &["super_admin"]).await;
    let secret = hrms_auth::mfa::generate_secret();
    sqlx::query("UPDATE auth.users SET mfa_enabled = true, mfa_secret = $2 WHERE id = $1")
        .bind(admin)
        .bind(&secret)
        .execute(&db)
        .await
        .unwrap();
    set_mfa_policy(&db, "true").await;

    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("platform", "admin@platform.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "MFA_REQUIRED");

    let mut good = login_body("platform", "admin@platform.test", PASSWORD);
    good["totp_code"] = hrms_auth::mfa::current_code(&secret, "admin@platform.test")
        .unwrap()
        .into();
    let (status, body) = post_json(app(db), "/api/v1/auth/login", good).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!body["data"]["access_token"].as_str().unwrap().is_empty());
}

#[sqlx::test(migrations = "../../migrations")]
async fn tenant_and_token_are_required(db: PgPool) {
    let response = app(db)
        .oneshot(
            Request::builder()
                .uri("/api/v1/auth/me")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

fn token_for(tenant: Uuid, user: Uuid, roles: &[&str], perms: &[&str]) -> String {
    issue(
        &jwt_config(),
        user,
        tenant,
        roles.iter().map(|r| r.to_string()).collect(),
        perms.iter().map(|p| p.to_string()).collect(),
        0,
        900,
    )
    .unwrap()
}

async fn login_permissions(db: &PgPool, slug: &str, email: &str) -> (Vec<String>, Vec<String>) {
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body(slug, email, PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let roles = body["data"]["roles"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    let perms = body["data"]["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    (roles, perms)
}

#[sqlx::test(migrations = "../../migrations")]
async fn access_management_grants_extra_permissions_into_the_next_login(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    let employee = seed_user(&db, tenant, "employee@ABC.test", &["employee"]).await;
    let admin = seed_user(&db, tenant, "admin@ABC.test", &["tenant_admin"]).await;
    let outsider_tenant = seed_tenant(&db, "globex").await;
    let outsider = seed_user(&db, outsider_tenant, "other@globex.test", &["employee"]).await;

    // A real tenant_admin login carries its whole seeded permission set:
    // grant_permission refuses permissions the caller lacks, and role
    // grants require the role's permissions to be a subset of the caller's.
    // Read the seeded set from the database instead of hardcoding it, so the
    // fixture stays correct as new permissions are granted to the role.
    let admin_perms: Vec<String> = sqlx::query_scalar(
        "SELECT rp.permission_code FROM auth.roles r
         JOIN auth.role_permissions rp ON rp.role_id = r.id
         WHERE r.name = 'tenant_admin' AND r.tenant_id IS NULL
         ORDER BY rp.permission_code",
    )
    .fetch_all(&db)
    .await
    .unwrap();
    assert!(!admin_perms.is_empty(), "tenant_admin role must be seeded");
    let admin_token = token_for(
        tenant,
        admin,
        &["tenant_admin"],
        &admin_perms.iter().map(String::as_str).collect::<Vec<_>>(),
    );
    let employee_token = token_for(tenant, employee, &["employee"], &["leave.apply"]);

    let (status, body) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/access/users",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["data"].as_array().unwrap().len(), 2);

    let (status, _) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/access/users",
        Some(&employee_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The grant guard: nobody hands out a permission they do not hold.
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{employee}/permissions"),
        Some(&employee_token),
        Some(serde_json::json!({ "code": "reports.export" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Grant an extra permission and a role; the next login must carry both.
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{employee}/permissions"),
        Some(&admin_token),
        Some(serde_json::json!({ "code": "reports.export" })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{employee}/roles"),
        Some(&admin_token),
        Some(serde_json::json!({ "role": "manager" })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (roles, perms) = login_permissions(&db, "ABC", "employee@ABC.test").await;
    assert!(roles.contains(&"manager".to_string()));
    assert!(perms.contains(&"reports.export".to_string()));

    let (_, users) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/access/users",
        Some(&admin_token),
        None,
    )
    .await;
    let row = users["data"]["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["email"] == "employee@ABC.test")
        .unwrap();
    assert_eq!(row["extra_permissions"][0], "reports.export");

    // Guards: no wildcard, no unknown codes, no cross-tenant targets.
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{employee}/permissions"),
        Some(&admin_token),
        Some(serde_json::json!({ "code": "*" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{employee}/permissions"),
        Some(&admin_token),
        Some(serde_json::json!({ "code": "nope.nope" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{outsider}/permissions"),
        Some(&admin_token),
        Some(serde_json::json!({ "code": "reports.export" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // A tenant admin cannot mint a super admin.
    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        &format!("/api/v1/auth/access/users/{employee}/roles"),
        Some(&admin_token),
        Some(serde_json::json!({ "role": "super_admin" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Revoke both additions; the next login no longer carries them.
    let (status, _) = send_json(
        app(db.clone()),
        "DELETE",
        &format!("/api/v1/auth/access/users/{employee}/permissions/reports.export"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = send_json(
        app(db.clone()),
        "DELETE",
        &format!("/api/v1/auth/access/users/{employee}/roles/manager"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (roles, perms) = login_permissions(&db, "ABC", "employee@ABC.test").await;
    assert!(!roles.contains(&"manager".to_string()));
    assert!(!perms.contains(&"reports.export".to_string()));
}

fn tenant_url(name: &str) -> String {
    let base = std::env::var("DATABASE_URL").expect("DATABASE_URL for the test server");
    let (head, _) = base.rsplit_once('/').expect("url path");
    format!("{head}/{name}")
}

#[sqlx::test(migrations = "../../migrations")]
async fn authenticated_requests_are_routed_to_the_tenant_database(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    let db_name = format!("hrms_auth_route_{}", Uuid::new_v4().simple());
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "CREATE DATABASE \"{db_name}\""
    )))
    .execute(&db)
    .await
    .unwrap();
    let tenant_pool = hrms_database::connect_and_migrate(&tenant_url(&db_name))
        .await
        .expect("tenant database migrates with the shared schema");

    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'ABC', $2)")
        .bind(tenant)
        .bind(format!("ABC-{}", Uuid::new_v4().simple()))
        .execute(&tenant_pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
         VALUES ($1, 'tenant.only@ABC.test', 'Tenant Only', 'unused')",
    )
    .bind(tenant)
    .execute(&tenant_pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO shared.tenant_databases (tenant_id, db_name, status) VALUES ($1, $2, 'active')",
    )
    .bind(tenant)
    .bind(&db_name)
    .execute(&db)
    .await
    .unwrap();

    let token = token_for(
        tenant,
        Uuid::new_v4(),
        &["employee"],
        &["auth.access.manage"],
    );
    let (status, body) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/access/users",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let emails: Vec<String> = body["data"]["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["email"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(emails, vec!["tenant.only@ABC.test".to_string()]);

    // A suspended mapping is refused; it never falls back to the master database.
    sqlx::query("UPDATE shared.tenant_databases SET status = 'suspended' WHERE tenant_id = $1")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    let (status, _) = send_json(
        app(db.clone()),
        "GET",
        "/api/v1/auth/access/users",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    tenant_pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP DATABASE IF EXISTS \"{db_name}\" WITH (FORCE)"
    )))
    .execute(&db)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn login_resolves_the_tenant_database(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    let db_name = format!("hrms_auth_login_{}", Uuid::new_v4().simple());
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "CREATE DATABASE \"{db_name}\""
    )))
    .execute(&db)
    .await
    .unwrap();
    let tenant_pool = hrms_database::connect_and_migrate(&tenant_url(&db_name))
        .await
        .expect("tenant database migrates");

    sqlx::query("INSERT INTO org.tenants (id, name, slug) VALUES ($1, 'ABC', 'ABC')")
        .bind(tenant)
        .execute(&tenant_pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO auth.users (tenant_id, email, full_name, password_hash)
         VALUES ($1, 'login.only@ABC.test', 'Login Only', $2)",
    )
    .bind(tenant)
    .bind(hrms_security::hash_password(PASSWORD).unwrap())
    .execute(&tenant_pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO shared.tenant_databases (tenant_id, db_name, status) VALUES ($1, $2, 'active')",
    )
    .bind(tenant)
    .bind(&db_name)
    .execute(&db)
    .await
    .unwrap();

    // The user exists only in the tenant database; login must resolve it there.
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ABC", "login.only@ABC.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["data"]["tenant_id"].as_str().unwrap(),
        tenant.to_string()
    );

    tenant_pool.close().await;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "DROP DATABASE IF EXISTS \"{db_name}\" WITH (FORCE)"
    )))
    .execute(&db)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../migrations")]
async fn refresh_tokens_rotate_and_reuse_revokes_the_family(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    seed_user(&db, tenant, "employee@ABC.test", &["employee"]).await;

    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ABC", "employee@ABC.test", PASSWORD),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let original = body["data"]["refresh_token"].as_str().unwrap().to_string();

    let (status, rotated_body) = post_json(
        app(db.clone()),
        "/api/v1/auth/refresh",
        serde_json::json!({ "refresh_token": original }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rotated_body}");
    let rotated = rotated_body["data"]["refresh_token"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(rotated, original);
    assert!(
        !rotated_body["data"]["access_token"]
            .as_str()
            .unwrap()
            .is_empty()
    );

    // Replaying the consumed token while its successor is alive is the
    // benign multi-tab race: 409, and the family is NOT revoked.
    let (status, _) = post_json(
        app(db.clone()),
        "/api/v1/auth/refresh",
        serde_json::json!({ "refresh_token": original }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // The successor still rotates fine after that benign replay.
    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/refresh",
        serde_json::json!({ "refresh_token": rotated }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let second = body["data"]["refresh_token"].as_str().unwrap().to_string();

    // Now the original's successor is itself consumed (no longer alive), so
    // replaying the original looks like theft: 401 and the family dies.
    let (status, _) = post_json(
        app(db.clone()),
        "/api/v1/auth/refresh",
        serde_json::json!({ "refresh_token": original }),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _) = post_json(
        app(db.clone()),
        "/api/v1/auth/refresh",
        serde_json::json!({ "refresh_token": second }),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "family revoked after theft replay"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn update_me_and_change_password(db: PgPool) {
    let tenant = seed_tenant(&db, "ABC").await;
    let user = seed_user(&db, tenant, "employee@ABC.test", &["employee"]).await;
    let token = token_for(tenant, user, &["employee"], &[]);

    let (status, body) = send_json(
        app(db.clone()),
        "PATCH",
        "/api/v1/auth/me",
        Some(&token),
        Some(serde_json::json!({
            "full_name": "Ada Lovelace",
            "job_title": "HR Manager",
            "language": "de",
            "timezone": "Europe/Berlin",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["full_name"], "Ada Lovelace");
    assert_eq!(body["data"]["job_title"], "HR Manager");
    assert_eq!(body["data"]["timezone"], "Europe/Berlin");

    // Wrong current password is rejected; the right one rotates the hash and
    // kills existing refresh sessions.
    let (status, _) = post_json(
        app(db.clone()),
        "/api/v1/auth/change-password",
        serde_json::json!({ "current_password": "nope-nope-nope", "new_password": "new-password-456" }),
    )
    .await;
    // No Authorization header on post_json: 401 before the password check.
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/change-password",
        Some(&token),
        Some(serde_json::json!({ "current_password": "nope-nope-nope", "new_password": "new-password-456" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, body) = send_json(
        app(db.clone()),
        "POST",
        "/api/v1/auth/change-password",
        Some(&token),
        Some(
            serde_json::json!({ "current_password": PASSWORD, "new_password": "new-password-456" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");

    let (status, _) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ABC", "employee@ABC.test", PASSWORD),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "old password no longer works"
    );

    let (status, body) = post_json(
        app(db.clone()),
        "/api/v1/auth/login",
        login_body("ABC", "employee@ABC.test", "new-password-456"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["full_name"], "Ada Lovelace");
}
