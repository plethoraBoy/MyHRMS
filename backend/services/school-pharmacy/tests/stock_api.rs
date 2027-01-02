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

// ------------------------------------------------- DB-level consistency

async fn seed_medicine_row(db: &PgPool, tenant: Uuid, name: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO school.medicines (tenant_id, name) VALUES ($1, $2) RETURNING id",
    )
    .bind(tenant)
    .bind(name)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn seed_location_row(db: &PgPool, tenant: Uuid, code: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO school.inventory_locations (tenant_id, name, code) \
         VALUES ($1, $2, $3) RETURNING id",
    )
    .bind(tenant)
    .bind(code)
    .bind(code)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn balance_of(
    db: &PgPool,
    tenant: Uuid,
    medicine: Uuid,
    location: Option<Uuid>,
) -> Option<i32> {
    sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances \
         WHERE tenant_id = $1 AND medicine_id = $2 AND location_id IS NOT DISTINCT FROM $3",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(location)
    .fetch_optional(db)
    .await
    .unwrap()
}

async fn batch_sum(db: &PgPool, tenant: Uuid, medicine: Uuid, location: Option<Uuid>) -> i64 {
    sqlx::query_scalar(
        "SELECT COALESCE(sum(quantity), 0)::bigint FROM school.medicine_batches \
         WHERE tenant_id = $1 AND medicine_id = $2 \
           AND location_id IS NOT DISTINCT FROM $3 AND is_active",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(location)
    .fetch_one(db)
    .await
    .unwrap()
}

async fn latest_ledger_balance(db: &PgPool, tenant: Uuid, medicine: Uuid) -> Option<i32> {
    sqlx::query_scalar(
        "SELECT balance_after FROM school.stock_transactions \
         WHERE tenant_id = $1 AND medicine_id = $2 ORDER BY performed_at DESC, id DESC LIMIT 1",
    )
    .bind(tenant)
    .bind(medicine)
    .fetch_optional(db)
    .await
    .unwrap()
}

fn db_message(err: sqlx::Error) -> String {
    match err {
        sqlx::Error::Database(e) => e.message().to_string(),
        other => other.to_string(),
    }
}

/// Receipt, issue (single batch and FEFO across batches) and adjustment
/// paths leave every quantity store in step, and an unattached adjustment
/// stays a reported divergence instead of a rejected write.
#[sqlx::test(migrations = "../../migrations")]
async fn stock_write_paths_keep_batch_balance_and_ledger_in_step(db: PgPool) {
    let tenant = seed_tenant(&db, "pharma-sync").await;
    let user = seed_user(&db, tenant, "admin@pharma-sync.local").await;
    let admin = token(
        tenant,
        user,
        &[
            "school.medicines.manage",
            "school.medicines.view",
            "school.stock.manage",
            "school.stock.view",
        ],
    );

    let (status, medicine) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines",
        &admin,
        Some(json!({ "name": "Amoxicillin 250mg" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{medicine}");
    let medicine_id = Uuid::parse_str(medicine["data"]["id"].as_str().unwrap()).unwrap();

    let (status, location) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/inventory-locations",
        &admin,
        Some(json!({ "name": "Main store", "code": "MAIN" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{location}");
    let location_id = Uuid::parse_str(location["data"]["id"].as_str().unwrap()).unwrap();

    // Creating a batch moves the balance with it.
    let (status, batch) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/pharmacy/medicines/{medicine_id}/batches"),
        &admin,
        Some(json!({
            "batch_number": "B-1", "quantity": 10,
            "received_date": "2026-01-01", "expiry_date": "2027-01-01",
            "location_id": location_id
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{batch}");
    let batch_id = batch["data"]["id"].as_str().unwrap().to_string();
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(10)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        10
    );

    // Receipt into the batch.
    let (status, receipt) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "location_id": location_id, "quantity": 5
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{receipt}");
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(15)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        15
    );
    assert_eq!(
        latest_ledger_balance(&db, tenant, medicine_id).await,
        Some(15)
    );

    // Issue from the batch.
    let (status, issue) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "location_id": location_id, "quantity": 7
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{issue}");
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(8)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        8
    );
    assert_eq!(
        latest_ledger_balance(&db, tenant, medicine_id).await,
        Some(8)
    );

    // A second, earlier-expiring batch: a batch-less issue consumes both
    // batches (FEFO) while the balance falls by the total.
    let (status, batch2) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/pharmacy/medicines/{medicine_id}/batches"),
        &admin,
        Some(json!({
            "batch_number": "B-2", "quantity": 6,
            "received_date": "2026-02-01", "expiry_date": "2026-06-01",
            "location_id": location_id
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{batch2}");
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        14
    );
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(14)
    );

    let (status, issue) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "location_id": location_id, "quantity": 9
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{issue}");
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(5)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        5
    );
    assert_eq!(
        latest_ledger_balance(&db, tenant, medicine_id).await,
        Some(5)
    );

    // A batch-attributed adjustment moves both stores.
    let (status, adjustment) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "location_id": location_id, "quantity_delta": 2, "reason": "Count correction"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{adjustment}");
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(7)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        7
    );
    assert_eq!(
        latest_ledger_balance(&db, tenant, medicine_id).await,
        Some(7)
    );

    // An unattached adjustment is allowed: it moves the balance and the
    // ledger only, and reconciliation reports the batch delta.
    let (status, _) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "location_id": location_id,
            "quantity_delta": 3, "reason": "Shrinkage"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(10)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        7
    );
    assert_eq!(
        latest_ledger_balance(&db, tenant, medicine_id).await,
        Some(10)
    );

    let (status, report) = send(
        app(db.clone()),
        "GET",
        "/api/v1/pharmacy/stock/reconciliation",
        &admin,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{report}");
    assert_eq!(report["data"]["mismatch_count"], 1, "{report}");

    // A later batch-attributed write moves both stores by the same delta and
    // preserves the unattached divergence instead of silently resetting it.
    let (status, receipt) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(json!({ "medicine_id": medicine_id, "batch_id": batch_id, "quantity": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{receipt}");
    assert_eq!(
        balance_of(&db, tenant, medicine_id, Some(location_id)).await,
        Some(11)
    );
    assert_eq!(
        batch_sum(&db, tenant, medicine_id, Some(location_id)).await,
        8
    );
    assert_eq!(
        latest_ledger_balance(&db, tenant, medicine_id).await,
        Some(11)
    );
}

/// A named batch is authoritative for its location: writes at another
/// location are refused instead of moving the wrong balance row, and an
/// omitted location falls back to the batch's location.
#[sqlx::test(migrations = "../../migrations")]
async fn named_batch_location_is_authoritative(db: PgPool) {
    let tenant = seed_tenant(&db, "pharma-loc").await;
    let user = seed_user(&db, tenant, "admin@pharma-loc.local").await;
    let admin = token(
        tenant,
        user,
        &[
            "school.medicines.manage",
            "school.medicines.view",
            "school.stock.manage",
            "school.stock.view",
        ],
    );

    let (_, medicine) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines",
        &admin,
        Some(json!({ "name": "Cetirizine 10mg" })),
    )
    .await;
    let medicine_id = medicine["data"]["id"].as_str().unwrap().to_string();
    let location_a = seed_location_row(&db, tenant, "SHELF-A").await;
    let location_b = seed_location_row(&db, tenant, "SHELF-B").await;

    let (status, batch) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/pharmacy/medicines/{medicine_id}/batches"),
        &admin,
        Some(json!({
            "batch_number": "LOC-1", "quantity": 10,
            "received_date": "2026-01-01", "expiry_date": "2027-01-01",
            "location_id": location_a
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{batch}");
    let batch_id = batch["data"]["id"].as_str().unwrap().to_string();

    // Receipt at the wrong location is refused and changes nothing.
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "location_id": location_b, "quantity": 1
        })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // Issue at the wrong location is refused.
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "location_id": location_b, "quantity": 1
        })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // Adjustment at the wrong location is refused.
    let (status, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &admin,
        Some(json!({
            "medicine_id": medicine_id, "batch_id": batch_id,
            "location_id": location_b, "quantity_delta": 1, "reason": "Wrong shelf"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // Without a location the batch's location is used.
    let (status, receipt) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &admin,
        Some(json!({ "medicine_id": medicine_id, "batch_id": batch_id, "quantity": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{receipt}");
    assert_eq!(
        balance_of(
            &db,
            tenant,
            Uuid::parse_str(&medicine_id).unwrap(),
            Some(location_a)
        )
        .await,
        Some(11)
    );
    assert_eq!(
        balance_of(
            &db,
            tenant,
            Uuid::parse_str(&medicine_id).unwrap(),
            Some(location_b)
        )
        .await,
        None
    );
}

/// Direct SQL that would break an invariant is rejected by the database.
#[sqlx::test(migrations = "../../migrations")]
async fn direct_sql_stock_violations_are_rejected(db: PgPool) {
    let tenant = seed_tenant(&db, "pharma-guard").await;
    let user = seed_user(&db, tenant, "guard@pharma-guard.local").await;
    let medicine = seed_medicine_row(&db, tenant, "Ibuprofen 400mg").await;
    let location = seed_location_row(&db, tenant, "GUARD-A").await;

    sqlx::query(
        "INSERT INTO school.stock_balances (tenant_id, medicine_id, location_id, quantity) \
         VALUES ($1, $2, $3, 10)",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(location)
    .execute(&db)
    .await
    .unwrap();

    // A ledger row must match the balance it claims.
    let err = sqlx::query(
        "INSERT INTO school.stock_transactions \
         (tenant_id, medicine_id, location_id, transaction_type, quantity, balance_after, performed_by) \
         VALUES ($1, $2, $3, 'adjustment', 1, 9, $4)",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(location)
    .bind(user)
    .execute(&db)
    .await
    .unwrap_err();
    assert!(
        db_message(err).contains("balance_after"),
        "ledger mismatch must name balance_after"
    );

    // The truthful row is accepted.
    sqlx::query(
        "INSERT INTO school.stock_transactions \
         (tenant_id, medicine_id, location_id, transaction_type, quantity, balance_after, performed_by) \
         VALUES ($1, $2, $3, 'adjustment', 1, 10, $4)",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(location)
    .bind(user)
    .execute(&db)
    .await
    .unwrap();

    // A batch write moves the balance by the same delta.
    let batch: Uuid = sqlx::query_scalar(
        "INSERT INTO school.medicine_batches \
         (tenant_id, medicine_id, batch_number, quantity, received_date, expiry_date, location_id) \
         VALUES ($1, $2, 'GUARD-B1', 5, CURRENT_DATE, CURRENT_DATE + 30, $3) RETURNING id",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(location)
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(
        balance_of(&db, tenant, medicine, Some(location)).await,
        Some(15)
    );
    sqlx::query("UPDATE school.medicine_batches SET quantity = quantity - 5 WHERE id = $1")
        .bind(batch)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(
        balance_of(&db, tenant, medicine, Some(location)).await,
        Some(10)
    );

    // A ledger row cannot name a batch stored at another location.
    let err = sqlx::query(
        "INSERT INTO school.stock_transactions \
         (tenant_id, medicine_id, batch_id, location_id, transaction_type, quantity, balance_after, performed_by) \
         VALUES ($1, $2, $3, NULL, 'adjustment', 5, 0, $4)",
    )
    .bind(tenant)
    .bind(medicine)
    .bind(batch)
    .bind(user)
    .execute(&db)
    .await
    .unwrap_err();
    assert!(
        db_message(err).contains("stored at location"),
        "batch attribution must be checked"
    );

    // Negative quantities are rejected in both stores.
    let err = sqlx::query("UPDATE school.stock_balances SET quantity = -1 WHERE tenant_id = $1")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(
        db_message(err).contains("must not be negative"),
        "negative balances must be rejected"
    );
    let err = sqlx::query("UPDATE school.medicine_batches SET quantity = -1 WHERE id = $1")
        .bind(batch)
        .execute(&db)
        .await
        .unwrap_err();
    assert!(!db_message(err).is_empty());

    // A balance-only move (what an unattached adjustment does) is allowed;
    // it is a reported divergence, not a database violation.
    sqlx::query("UPDATE school.stock_balances SET quantity = quantity + 4 WHERE tenant_id = $1")
        .bind(tenant)
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(
        balance_of(&db, tenant, medicine, Some(location)).await,
        Some(14)
    );
}

#[sqlx::test(migrations = "../../migrations")]
async fn cross_tenant_reference_ids_are_rejected(db: PgPool) {
    let tenant_a = seed_tenant(&db, "pharma-xref-a").await;
    let tenant_b = seed_tenant(&db, "pharma-xref-b").await;
    let admin_a = seed_user(&db, tenant_a, "admin@xref-a.local").await;
    let admin_b = seed_user(&db, tenant_b, "admin@xref-b.local").await;
    let token_a = token(
        tenant_a,
        admin_a,
        &[
            "school.medicines.manage",
            "school.medicines.view",
            "school.stock.manage",
            "school.stock.view",
        ],
    );
    let token_b = token(
        tenant_b,
        admin_b,
        &[
            "school.medicines.manage",
            "school.medicines.view",
            "school.stock.manage",
            "school.stock.view",
        ],
    );

    // Seed tenant-owned refs in tenant B (the "other" tenant).
    let (s, cat_b) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines/categories",
        &token_b,
        Some(json!({"name": "Analgesic", "code": "ANL"})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{cat_b}");
    let cat_b_id = cat_b["data"]["id"].as_str().unwrap().to_string();

    let (s, med_b) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines",
        &token_b,
        Some(json!({"name": "TenantB Med"})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{med_b}");
    let med_b_id = med_b["data"]["id"].as_str().unwrap().to_string();

    let (s, loc_b) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/inventory-locations",
        &token_b,
        Some(json!({"name": "TenantB Store", "code": "B-STORE"})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{loc_b}");
    let loc_b_id = loc_b["data"]["id"].as_str().unwrap().to_string();

    let inst_b: Uuid = sqlx::query_scalar(
        "INSERT INTO school.institutions (tenant_id, name, code) VALUES ($1, 'B Inst', 'BINST') RETURNING id",
    )
    .bind(tenant_b)
    .fetch_one(&db)
    .await
    .unwrap();

    let student_b: Uuid = sqlx::query_scalar(
        "INSERT INTO school.students (tenant_id, student_id, first_name, last_name) VALUES ($1, 'B-001', 'Bee', 'Student') RETURNING id",
    )
    .bind(tenant_b)
    .fetch_one(&db)
    .await
    .unwrap();

    let op_case_b: Uuid = sqlx::query_scalar(
        "INSERT INTO school.op_cases (tenant_id, case_number, student_id_ref, created_by) VALUES ($1, 'OP-B-1', $2, $3) RETURNING id",
    )
    .bind(tenant_b)
    .bind(student_b)
    .bind(admin_b)
    .fetch_one(&db)
    .await
    .unwrap();

    // Tenant A own medicine/location for valid base.
    let (s, med_a) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines",
        &token_a,
        Some(json!({"name": "TenantA Med"})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{med_a}");
    let med_a_id = med_a["data"]["id"].as_str().unwrap();

    let (s, loc_a) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/inventory-locations",
        &token_a,
        Some(json!({"name": "TenantA Store", "code": "A-STORE"})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{loc_a}");
    let loc_a_id = loc_a["data"]["id"].as_str().unwrap();

    // 1) create medicine with other-tenant category_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/medicines",
        &token_a,
        Some(json!({"name": "BadCat", "category_id": cat_b_id})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(
        body["message"]
            .as_str()
            .unwrap_or("")
            .contains("category not found"),
        "{body}"
    );

    // 2) update medicine with other-tenant category_id
    let (s, body) = send(
        app(db.clone()),
        "PATCH",
        &format!("/api/v1/pharmacy/medicines/{med_a_id}"),
        &token_a,
        Some(json!({"category_id": cat_b_id})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 3) create batch with other-tenant medicine_id (path)
    let (s, body) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/pharmacy/medicines/{med_b_id}/batches"),
        &token_a,
        Some(json!({
            "batch_number": "X1",
            "quantity": 1,
            "received_date": "2027-01-01",
            "expiry_date": "2028-01-01"
        })),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 4) create batch with other-tenant location_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        &format!("/api/v1/pharmacy/medicines/{med_a_id}/batches"),
        &token_a,
        Some(json!({
            "batch_number": "X2",
            "quantity": 1,
            "received_date": "2027-01-01",
            "expiry_date": "2028-01-01",
            "location_id": loc_b_id
        })),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 5) receipt with other-tenant medicine_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &token_a,
        Some(json!({"medicine_id": med_b_id, "quantity": 1})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 6) receipt with other-tenant location_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &token_a,
        Some(json!({"medicine_id": med_a_id, "quantity": 1, "location_id": loc_b_id})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 7) issue with other-tenant medicine_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &token_a,
        Some(json!({"medicine_id": med_b_id, "quantity": 1})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 8) issue with other-tenant issued_to_student_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &token_a,
        Some(json!({"medicine_id": med_a_id, "quantity": 1, "issued_to_student_id": student_b.to_string()})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 9) issue with other-tenant op_case_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/issues",
        &token_a,
        Some(json!({"medicine_id": med_a_id, "quantity": 1, "op_case_id": op_case_b.to_string()})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 10) adjustment with other-tenant medicine_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &token_a,
        Some(json!({"medicine_id": med_b_id, "quantity_delta": 1, "reason": "test"})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 11) adjustment with other-tenant location_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/adjustments",
        &token_a,
        Some(json!({"medicine_id": med_a_id, "location_id": loc_b_id, "quantity_delta": 1, "reason": "test"})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // 12) inventory location with other-tenant institution_id
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/inventory-locations",
        &token_a,
        Some(json!({"name": "Bad Loc", "code": "BAD-LOC", "institution_id": inst_b.to_string()})),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    // Sanity: own refs still work (location with own/no institution, receipt with own ids)
    let (s, body) = send(
        app(db.clone()),
        "POST",
        "/api/v1/pharmacy/stock/receipts",
        &token_a,
        Some(json!({"medicine_id": med_a_id, "quantity": 2, "location_id": loc_a_id})),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{body}");
}
