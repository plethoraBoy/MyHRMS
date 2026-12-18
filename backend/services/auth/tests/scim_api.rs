//! Database-backed tests for the SCIM 2.0 provisioning API.
//! Requires DATABASE_URL (see backend/.env.example); #[sqlx::test] creates an
//! isolated database per test and applies backend/migrations.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use hrms_auth::api;
use hrms_security::{JwtConfig, verify_password};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const SCIM_TOKEN: &str = "integration-scim-token";
const INTERNAL_TOKEN: &str = "integration-internal-token";
const TENANT_EXTENSION: &str = "urn:myhrms:params:scim:schemas:extension:tenant";

fn jwt_config() -> JwtConfig {
    JwtConfig {
        secret: "integration-test-secret-at-least-32b".into(),
        issuer: "hrms-test".into(),
    }
}

fn app(db: PgPool) -> Router {
    app_with_token(db, Some(SCIM_TOKEN))
}

fn app_with_token(db: PgPool, token: Option<&str>) -> Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    api::router(db, jwt_config(), INTERNAL_TOKEN.into())
        .layer(axum::Extension(pools))
        .layer(axum::Extension(api::ScimToken(token.map(str::to_string))))
}

async fn seed_tenant(db: &PgPool, slug: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO org.tenants (name, slug) VALUES ($1, $1) RETURNING id")
        .bind(slug)
        .fetch_one(db)
        .await
        .unwrap()
}

async fn send(
    app: Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    tenant: Option<Uuid>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    if let Some(tenant) = tenant {
        builder = builder.header("x-tenant-id", tenant.to_string());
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

fn user_payload(email: &str, given: &str, family: &str) -> Value {
    json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
        "userName": email,
        "name": { "givenName": given, "familyName": family },
        "password": "from-scim-never-accepted",
        "active": true,
    })
}

#[sqlx::test(migrations = "../../migrations")]
async fn scim_requires_the_configured_bearer_token(db: PgPool) {
    // Missing token.
    let (status, body) = send(app(db.clone()), "GET", "/scim/v2/Users", None, None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    assert_eq!(
        body["schemas"][0],
        "urn:ietf:params:scim:api:messages:2.0:Error"
    );

    // Wrong token.
    let (status, _) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users",
        Some("wrong-token"),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Unconfigured deployment: 503 regardless of what the caller sends.
    let (status, body) = send(
        app_with_token(db, None),
        "GET",
        "/scim/v2/ServiceProviderConfig",
        Some(SCIM_TOKEN),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["detail"], "SCIM is not configured");
}

#[sqlx::test(migrations = "../../migrations")]
async fn discovery_documents_are_served(db: PgPool) {
    for (uri, schema) in [
        (
            "/scim/v2/ServiceProviderConfig",
            "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig",
        ),
        (
            "/scim/v2/ResourceTypes",
            "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ),
        (
            "/scim/v2/Schemas",
            "urn:ietf:params:scim:api:messages:2.0:ListResponse",
        ),
    ] {
        let (status, body) = send(app(db.clone()), "GET", uri, Some(SCIM_TOKEN), None, None).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {body}");
        assert_eq!(body["schemas"][0], schema, "{uri}");
    }
    let (_, config) = send(
        app(db),
        "GET",
        "/scim/v2/ServiceProviderConfig",
        Some(SCIM_TOKEN),
        None,
        None,
    )
    .await;
    assert_eq!(config["patch"]["supported"], true);
    assert_eq!(config["filter"]["supported"], true);
}

#[sqlx::test(migrations = "../../migrations")]
async fn create_list_filter_disable_and_delete(db: PgPool) {
    let tenant = seed_tenant(&db, "acme").await;

    let (status, created) = send(
        app(db.clone()),
        "POST",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(tenant),
        Some(user_payload("Alice@Acme.test", "Alice", "Admin")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["userName"], "alice@acme.test");
    assert_eq!(created["active"], true);
    assert_eq!(created["name"]["givenName"], "Alice");
    assert_eq!(created["name"]["familyName"], "Admin");
    assert_eq!(created[TENANT_EXTENSION]["tenantId"], tenant.to_string());
    let id = created["id"].as_str().unwrap().to_string();
    let user_id: Uuid = id.parse().unwrap();

    // SCIM passwords are never accepted: the stored hash is a random secret.
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM auth.users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert!(
        !verify_password("from-scim-never-accepted", &hash).unwrap(),
        "the password sent over SCIM must not be usable"
    );

    // List envelope.
    let (status, listed) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(tenant),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    assert_eq!(listed["totalResults"], 1);
    assert_eq!(
        listed["schemas"][0],
        "urn:ietf:params:scim:api:messages:2.0:ListResponse"
    );
    assert_eq!(listed["Resources"][0]["id"], id);

    // Minimal filter, case-insensitive on the value.
    let (status, filtered) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users?filter=userName%20eq%20%22ALICE@acme.test%22",
        Some(SCIM_TOKEN),
        Some(tenant),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{filtered}");
    assert_eq!(filtered["totalResults"], 1, "{filtered}");
    let (_, none) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users?filter=userName%20eq%20%22bob@acme.test%22",
        Some(SCIM_TOKEN),
        Some(tenant),
        None,
    )
    .await;
    assert_eq!(none["totalResults"], 0, "{none}");

    // Only userName eq is supported; anything else is invalidFilter.
    let (status, bad) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users?filter=emails.value%20eq%20%22x%22",
        Some(SCIM_TOKEN),
        Some(tenant),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(bad["scimType"], "invalidFilter");

    // Disable via PATCH active=false, like an IdP deprovisioning.
    let (status, disabled) = send(
        app(db.clone()),
        "PATCH",
        &format!("/scim/v2/Users/{id}"),
        Some(SCIM_TOKEN),
        Some(tenant),
        Some(json!({
            "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            "Operations": [{ "op": "replace", "path": "active", "value": false }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{disabled}");
    assert_eq!(disabled["active"], false);
    let db_status: String = sqlx::query_scalar("SELECT status FROM auth.users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(db_status, "disabled");

    // Re-enable.
    let (status, enabled) = send(
        app(db.clone()),
        "PATCH",
        &format!("/scim/v2/Users/{id}"),
        Some(SCIM_TOKEN),
        Some(tenant),
        Some(json!({
            "Operations": [{ "op": "replace", "path": "active", "value": true }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{enabled}");
    assert_eq!(enabled["active"], true);

    // Delete is real.
    let (status, _) = send(
        app(db.clone()),
        "DELETE",
        &format!("/scim/v2/Users/{id}"),
        Some(SCIM_TOKEN),
        Some(tenant),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, missing) = send(
        app(db.clone()),
        "GET",
        &format!("/scim/v2/Users/{id}"),
        Some(SCIM_TOKEN),
        Some(tenant),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        missing["schemas"][0],
        "urn:ietf:params:scim:api:messages:2.0:Error"
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn create_conflicts_on_duplicate_user_name(db: PgPool) {
    let tenant = seed_tenant(&db, "acme").await;
    let (status, first) = send(
        app(db.clone()),
        "POST",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(tenant),
        Some(user_payload("dup@acme.test", "Dup", "User")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{first}");

    // Retrying the same create is deterministic: 409 uniqueness, no duplicate.
    for _ in 0..2 {
        let (status, conflict) = send(
            app(db.clone()),
            "POST",
            "/scim/v2/Users",
            Some(SCIM_TOKEN),
            Some(tenant),
            Some(user_payload("DUP@acme.test", "Dup", "User")),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT, "{conflict}");
        assert_eq!(conflict["scimType"], "uniqueness");
        assert_eq!(
            conflict["schemas"][0],
            "urn:ietf:params:scim:api:messages:2.0:Error"
        );
    }
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM auth.users WHERE tenant_id = $1 AND lower(email) = 'dup@acme.test'",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(count, 1, "a retried create must not duplicate the user");
}

#[sqlx::test(migrations = "../../migrations")]
async fn tenants_are_isolated_and_the_payload_extension_selects_the_tenant(db: PgPool) {
    let alpha = seed_tenant(&db, "alpha").await;
    let beta = seed_tenant(&db, "beta").await;

    // Alpha via the X-Tenant-Id header.
    let (status, a) = send(
        app(db.clone()),
        "POST",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(alpha),
        Some(user_payload("shared@corp.test", "A", "One")),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{a}");

    // Beta via the tenant extension in the payload; the same email is a
    // different user in a different tenant.
    let mut beta_payload = user_payload("shared@corp.test", "B", "Two");
    beta_payload[TENANT_EXTENSION] = json!(beta.to_string());
    let (status, b) = send(
        app(db.clone()),
        "POST",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        None,
        Some(beta_payload),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{b}");

    // Lists only show the resolved tenant.
    let (_, alpha_list) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(alpha),
        None,
    )
    .await;
    assert_eq!(alpha_list["totalResults"], 1, "{alpha_list}");
    assert_eq!(alpha_list["Resources"][0]["id"], a["id"]);

    // Cross-tenant access by id is a 404, never another tenant's data.
    let b_id = b["id"].as_str().unwrap();
    for (method, body) in [
        ("GET", None),
        (
            "PATCH",
            Some(json!({
                "Operations": [{ "op": "replace", "path": "active", "value": false }]
            })),
        ),
        ("DELETE", None),
    ] {
        let (status, _) = send(
            app(db.clone()),
            method,
            &format!("/scim/v2/Users/{b_id}"),
            Some(SCIM_TOKEN),
            Some(alpha),
            body,
        )
        .await;
        assert_eq!(
            status,
            StatusCode::NOT_FOUND,
            "{method} must not cross tenants"
        );
    }

    // Header and payload extension must agree when both are sent.
    let mut conflicting = user_payload("conflict@corp.test", "C", "Three");
    conflicting[TENANT_EXTENSION] = json!(beta.to_string());
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(alpha),
        Some(conflicting),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // A tenant is mandatory, and it must exist.
    let (status, missing) = send(
        app(db.clone()),
        "GET",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(missing["scimType"], "invalidValue");
    let (status, _) = send(
        app(db),
        "GET",
        "/scim/v2/Users",
        Some(SCIM_TOKEN),
        Some(Uuid::new_v4()),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
