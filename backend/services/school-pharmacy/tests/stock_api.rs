//! Database-backed tests for the school-pharmacy stock ledger. Verifies that
//! receipts and issues keep the three quantity stores (medicine batches,
//! stock balances, stock transactions) in agreement and that stock is
//! tenant-scoped.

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
    hrms_school_pharmacy::api::router(db, jwt_config(), "integration-internal-token".into())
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

#[sqlx::test(migrations = "../../migrations")]
async fn stock_receipt_and_issue_keep_batch_balance_and_ledger_in_sync(db: PgPool) {
    let tenant = seed_tenant(&db, "pharma-a").await;
    let other = seed_tenant(&db, "pharma-b").await;
    let admin_user = seed_user(&db, tenant, "admin@pharma-a.local").await;
    let outsider_user = seed_user(&db, other, "viewer@pharma-b.local").await;
    let admin = token(
        tenant,
        admin_user,
        &[
            "school.medicines.manage",
            "school.medicines.view",
            "school.stock.manage",
            "school.stock.view",
        ],
    );
    let outsider = token(other, outsider_user, &["school.stock.view"]);

    let (status, medicine) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines",
        &admin,
        Some(json!({ "name": "Paracetamol 500mg" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{medicine}");
    let medicine_id = medicine["data"]["id"].as_str().unwrap().to_string();

    // First receipt: no batch given, so the service creates one.
    let (status, receipt) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "quantity": 10, "unit_price": "2.50",
            "idempotency_key": Uuid::new_v4().to_string()
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{receipt}");
    let batch_id = receipt["data"]["batch_id"].as_str().unwrap().to_string();

    // The three quantity stores must agree after a receipt.
    let batch_qty: i32 =
        sqlx::query_scalar("SELECT quantity FROM school.medicine_batches WHERE id = $1")
            .bind(Uuid::parse_str(&batch_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    let balance: i32 = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE tenant_id = $1 AND medicine_id = $2",
    )
    .bind(tenant)
    .bind(Uuid::parse_str(&medicine_id).unwrap())
    .fetch_one(&db)
    .await
    .unwrap();
    let (ledger_qty, balance_after): (i32, i32) = sqlx::query_as(
        "SELECT quantity, balance_after FROM school.stock_transactions \
         WHERE tenant_id = $1 ORDER BY performed_at DESC LIMIT 1",
    )
    .bind(tenant)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(batch_qty, 10, "batch quantity follows the receipt");
    assert_eq!(balance, 10, "stock balance follows the receipt");
    assert_eq!((ledger_qty, balance_after), (10, 10), "ledger row matches");

    // Reusing an idempotency key is refused.
    let key = Uuid::new_v4().to_string();
    let body = json!({
        "medicine_id": medicine_id, "quantity": 5, "idempotency_key": key
    });
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(body),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Receive into the same batch: batch and balance both rise by 5 more.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(json!({ "medicine_id": medicine_id, "batch_id": batch_id, "quantity": 5 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let batch_qty: i32 =
        sqlx::query_scalar("SELECT quantity FROM school.medicine_batches WHERE id = $1")
            .bind(Uuid::parse_str(&batch_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    let balance: i32 = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE tenant_id = $1 AND medicine_id = $2",
    )
    .bind(tenant)
    .bind(Uuid::parse_str(&medicine_id).unwrap())
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(batch_qty, 20);
    assert_eq!(balance, 20);

    // Issue 12 from the batch: both stores fall by 12.
    let (status, issue) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &admin,
        Some(json!({ "medicine_id": medicine_id, "batch_id": batch_id, "quantity": 12 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{issue}");
    let batch_qty: i32 =
        sqlx::query_scalar("SELECT quantity FROM school.medicine_batches WHERE id = $1")
            .bind(Uuid::parse_str(&batch_id).unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    let balance: i32 = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE tenant_id = $1 AND medicine_id = $2",
    )
    .bind(tenant)
    .bind(Uuid::parse_str(&medicine_id).unwrap())
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(batch_qty, 8);
    assert_eq!(balance, 8);

    // Over-issue is refused and changes nothing.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &admin,
        Some(json!({ "medicine_id": medicine_id, "batch_id": batch_id, "quantity": 100 })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let balance: i32 = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE tenant_id = $1 AND medicine_id = $2",
    )
    .bind(tenant)
    .bind(Uuid::parse_str(&medicine_id).unwrap())
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(balance, 8);

    // Tenant isolation: another tenant sees no stock of mine.
    let (status, list) = send(
        app(db.clone()),
        "GET",
        "/api/v1/pharmacy/stock",
        &outsider,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["data"]["data"].as_array().unwrap().len(), 0);

    // Reconciliation after the receipt/issue flow: all three stores agree.
    let (status, report) = send(
        app(db.clone()),
        "GET",
        "/api/v1/pharmacy/stock/reconciliation",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{report}");
    assert_eq!(report["data"]["mismatch_count"], 0, "{report}");

    // A batch-attributed adjustment moves the batch and the balance together.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "quantity_delta": 1, "reason": "Physical count correction"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, report) = send(
        app(db.clone()),
        "GET",
        "/api/v1/pharmacy/stock/reconciliation",
        &admin,
        None,
    )
    .await;
    assert_eq!(report["data"]["mismatch_count"], 0, "{report}");

    // An unattached adjustment changes only the balance and the ledger; the
    // report surfaces the batch/balance delta instead of hiding it.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "quantity_delta": 2, "reason": "Shrinkage"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, report) = send(
        app(db.clone()),
        "GET",
        "/api/v1/pharmacy/stock/reconciliation",
        &admin,
        None,
    )
    .await;
    assert_eq!(report["data"]["mismatch_count"], 1, "{report}");
    assert_eq!(report["data"]["rows"][0]["balance_quantity"], 11);
    assert_eq!(report["data"]["rows"][0]["batch_quantity"], 9);
}
