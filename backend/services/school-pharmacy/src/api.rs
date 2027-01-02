use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Serialize)]
pub struct Paginated<T> {
    pub data: Vec<T>,
    pub meta: serde_json::Value,
}

fn paginated<T>(data: Vec<T>, total: i64, page: &PageRequest) -> Paginated<T> {
    Paginated {
        data,
        meta: serde_json::json!({
            "total": total,
            "page": page.page,
            "per_page": page.per_page,
        }),
    }
}

// ------------------------------------------------------------------ models

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct Medicine {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub category_id: Option<Uuid>,
    pub name: String,
    pub generic_name: Option<String>,
    pub brand_name: Option<String>,
    pub strength: Option<String>,
    pub dosage_form: Option<String>,
    pub manufacturer: Option<String>,
    pub supplier: Option<String>,
    pub min_stock_threshold: i32,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateMedicine {
    pub name: String,
    #[serde(default)]
    pub category_id: Option<Uuid>,
    #[serde(default)]
    pub generic_name: Option<String>,
    #[serde(default)]
    pub brand_name: Option<String>,
    #[serde(default)]
    pub strength: Option<String>,
    #[serde(default)]
    pub dosage_form: Option<String>,
    #[serde(default)]
    pub manufacturer: Option<String>,
    #[serde(default)]
    pub supplier: Option<String>,
    #[serde(default)]
    pub min_stock_threshold: Option<i32>,
}

#[derive(Deserialize)]
pub struct UpdateMedicine {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub category_id: Option<Option<Uuid>>,
    #[serde(default)]
    pub generic_name: Option<Option<String>>,
    #[serde(default)]
    pub brand_name: Option<Option<String>>,
    #[serde(default)]
    pub strength: Option<Option<String>>,
    #[serde(default)]
    pub dosage_form: Option<Option<String>>,
    #[serde(default)]
    pub manufacturer: Option<Option<String>>,
    #[serde(default)]
    pub supplier: Option<Option<String>>,
    #[serde(default)]
    pub min_stock_threshold: Option<i32>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct MedicineCategory {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub code: String,
    pub description: Option<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateMedicineCategory {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct MedicineBatch {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub medicine_id: Uuid,
    pub batch_number: String,
    pub manufacturer: Option<String>,
    pub supplier: Option<String>,
    pub purchase_price: Decimal,
    pub quantity: i32,
    pub received_date: NaiveDate,
    pub expiry_date: NaiveDate,
    pub location_id: Option<Uuid>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateMedicineBatch {
    pub batch_number: String,
    #[serde(default)]
    pub manufacturer: Option<String>,
    #[serde(default)]
    pub supplier: Option<String>,
    #[serde(default)]
    pub purchase_price: Option<Decimal>,
    pub quantity: i32,
    pub received_date: NaiveDate,
    pub expiry_date: NaiveDate,
    #[serde(default)]
    pub location_id: Option<Uuid>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct InventoryLocation {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub institution_id: Option<Uuid>,
    pub name: String,
    pub code: String,
    pub description: Option<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateInventoryLocation {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct StockBalance {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub medicine_id: Uuid,
    pub location_id: Option<Uuid>,
    pub quantity: i32,
    pub reserved: i32,
    pub updated_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct StockTransaction {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub medicine_id: Uuid,
    pub batch_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub transaction_type: String,
    pub quantity: i32,
    pub balance_after: i32,
    pub reference_type: Option<String>,
    pub reference_id: Option<Uuid>,
    pub performed_by: Uuid,
    pub performed_at: DateTime<Utc>,
    pub notes: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct StockReceipt {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub medicine_id: Uuid,
    pub batch_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub quantity: i32,
    pub unit_price: Decimal,
    pub received_by: Uuid,
    pub received_at: DateTime<Utc>,
    pub invoice_ref: Option<String>,
    pub notes: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateStockReceipt {
    pub medicine_id: Uuid,
    #[serde(default)]
    pub batch_id: Option<Uuid>,
    #[serde(default)]
    pub location_id: Option<Uuid>,
    pub quantity: i32,
    #[serde(default)]
    pub unit_price: Option<Decimal>,
    #[serde(default)]
    pub invoice_ref: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct StockIssue {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub medicine_id: Uuid,
    pub batch_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub quantity: i32,
    pub issued_to_student_id: Option<Uuid>,
    pub issued_by: Uuid,
    pub issued_at: DateTime<Utc>,
    pub op_case_id: Option<Uuid>,
    pub notes: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateStockIssue {
    pub medicine_id: Uuid,
    #[serde(default)]
    pub batch_id: Option<Uuid>,
    #[serde(default)]
    pub location_id: Option<Uuid>,
    pub quantity: i32,
    #[serde(default)]
    pub issued_to_student_id: Option<Uuid>,
    #[serde(default)]
    pub op_case_id: Option<Uuid>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct StockAdjustment {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub medicine_id: Uuid,
    pub batch_id: Option<Uuid>,
    pub location_id: Option<Uuid>,
    pub quantity_delta: i32,
    pub reason: String,
    pub adjusted_by: Uuid,
    pub adjusted_at: DateTime<Utc>,
    pub notes: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateStockAdjustment {
    pub medicine_id: Uuid,
    #[serde(default)]
    pub batch_id: Option<Uuid>,
    #[serde(default)]
    pub location_id: Option<Uuid>,
    pub quantity_delta: i32,
    pub reason: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

// ----------------------------------------------------------------- helpers

async fn audit(
    db: &Db,
    actor: Uuid,
    tenant_id: Uuid,
    action: &str,
    entity_type: &str,
    entity_id: Option<Uuid>,
    metadata: serde_json::Value,
) {
    if let Err(e) = sqlx::query(
        "INSERT INTO shared.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(tenant_id)
    .bind(actor)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(serde_json::to_value(&metadata).unwrap_or_default())
    .execute(db)
    .await
    {
        tracing::error!(%e, action, "audit write failed");
    }
}

async fn emit_event(
    db: &Db,
    tenant_id: Uuid,
    aggregate_type: &str,
    aggregate_id: Uuid,
    event_type: &str,
    payload: serde_json::Value,
) {
    if let Err(e) = enqueue_event(
        db,
        tenant_id,
        aggregate_type,
        aggregate_id,
        event_type,
        payload,
    )
    .await
    {
        tracing::error!(%e, event_type, "outbox event failed");
    }
}

async fn tenant_owns<'e>(
    exec: impl sqlx::Executor<'e, Database = sqlx::Postgres>,
    query: &'static str,
    tenant_id: Uuid,
    id: Uuid,
) -> ApiResult<bool> {
    let exists: bool = sqlx::query_scalar(query)
        .bind(id)
        .bind(tenant_id)
        .fetch_one(exec)
        .await
        .map_err(map_db_error)?;
    Ok(exists)
}

async fn ensure_tenant_ref<'e>(
    exec: impl sqlx::Executor<'e, Database = sqlx::Postgres>,
    query: &'static str,
    tenant_id: Uuid,
    id: Uuid,
    not_found: &'static str,
) -> ApiResult<()> {
    if !tenant_owns(exec, query, tenant_id, id).await? {
        return Err(ApiError::Validation(not_found.into()));
    }
    Ok(())
}

// ------------------------------------------------------- medicine handlers

#[derive(Deserialize)]
pub struct ListMedicines {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub search: Option<String>,
}

async fn list_medicines(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListMedicines>,
) -> ApiResult<Json<ApiResponse<Paginated<Medicine>>>> {
    require(&user, "school.medicines.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));
    let rows: Vec<Medicine> = sqlx::query_as::<_, Medicine>(
        r#"SELECT id, tenant_id, category_id, name, generic_name, brand_name, strength, dosage_form, manufacturer, supplier, min_stock_threshold, is_active, created_at, updated_at
           FROM school.medicines
           WHERE tenant_id = $1 AND ($2::text IS NULL OR name ILIKE $2 OR generic_name ILIKE $2 OR brand_name ILIKE $2)
           ORDER BY name LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(&search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.medicines
           WHERE tenant_id = $1 AND ($2::text IS NULL OR name ILIKE $2 OR generic_name ILIKE $2 OR brand_name ILIKE $2)"#,
    )
    .bind(user.tenant_id())
    .bind(&search)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn create_medicine(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateMedicine>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Medicine>>)> {
    require(&user, "school.medicines.manage")?;
    non_empty(&body.name, "name")?;
    let min_stock = body.min_stock_threshold.unwrap_or(0);

    if let Some(category_id) = body.category_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.medicine_categories WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            category_id,
            "category not found",
        )
        .await?;
    }

    let row = sqlx::query_as::<_, Medicine>(
        r#"INSERT INTO school.medicines
           (tenant_id, category_id, name, generic_name, brand_name, strength, dosage_form,
            manufacturer, supplier, min_stock_threshold, is_active, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,now(),now())
           RETURNING id, tenant_id, category_id, name, generic_name, brand_name, strength,
                     dosage_form, manufacturer, supplier, min_stock_threshold, is_active, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.category_id)
    .bind(body.name.trim())
    .bind(body.generic_name.as_deref())
    .bind(body.brand_name.as_deref())
    .bind(body.strength.as_deref())
    .bind(body.dosage_form.as_deref())
    .bind(body.manufacturer.as_deref())
    .bind(body.supplier.as_deref())
    .bind(min_stock)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.medicine.created",
        "medicine",
        Some(row.id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn get_medicine(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Medicine>>> {
    require(&user, "school.medicines.view")?;
    let row = sqlx::query_as::<_, Medicine>(
        "SELECT id, tenant_id, category_id, name, generic_name, brand_name, strength, dosage_form, manufacturer, supplier, min_stock_threshold, is_active, created_at, updated_at FROM school.medicines WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

async fn update_medicine(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateMedicine>,
) -> ApiResult<Json<ApiResponse<Medicine>>> {
    require(&user, "school.medicines.manage")?;

    if let Some(Some(category_id)) = body.category_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.medicine_categories WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            category_id,
            "category not found",
        )
        .await?;
    }

    let sql = String::from(
        "UPDATE school.medicines SET \
         name = COALESCE($3, name), \
         category_id = COALESCE($4, category_id), \
         generic_name = COALESCE($5, generic_name), \
         brand_name = COALESCE($6, brand_name), \
         strength = COALESCE($7, strength), \
         dosage_form = COALESCE($8, dosage_form), \
         manufacturer = COALESCE($9, manufacturer), \
         supplier = COALESCE($10, supplier), \
         min_stock_threshold = COALESCE($11, min_stock_threshold), \
         is_active = COALESCE($12, is_active), \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING id, tenant_id, category_id, name, generic_name, brand_name, strength, \
                   dosage_form, manufacturer, supplier, min_stock_threshold, is_active, created_at, updated_at",
    );

    let q = sqlx::query_as::<_, Medicine>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(user.tenant_id())
        .bind(body.name.as_deref().map(|s| s.trim().to_string()))
        .bind(body.category_id.flatten())
        .bind(body.generic_name.flatten())
        .bind(body.brand_name.flatten())
        .bind(body.strength.flatten())
        .bind(body.dosage_form.flatten())
        .bind(body.manufacturer.flatten())
        .bind(body.supplier.flatten())
        .bind(body.min_stock_threshold)
        .bind(body.is_active);

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.medicine.updated",
        "medicine",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------- medicine category handlers

async fn list_medicine_categories(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<MedicineCategory>>>> {
    require(&user, "school.medicines.view")?;
    let rows: Vec<MedicineCategory> = sqlx::query_as(
        "SELECT id, tenant_id, name, code, description, is_active, created_at FROM school.medicine_categories WHERE tenant_id = $1 ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_medicine_category(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateMedicineCategory>,
) -> ApiResult<(StatusCode, Json<ApiResponse<MedicineCategory>>)> {
    require(&user, "school.medicines.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;

    let row = sqlx::query_as::<_, MedicineCategory>(
        r#"INSERT INTO school.medicine_categories
           (tenant_id, name, code, description, is_active, created_at)
           VALUES ($1,$2,$3,$4,true,now())
           RETURNING id, tenant_id, name, code, description, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.name.trim())
    .bind(body.code.trim().to_uppercase())
    .bind(body.description.as_deref())
    .fetch_one(&db)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a category with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

// ------------------------------------------------------ medicine batches

#[derive(Deserialize)]
pub struct ListBatches {
    #[serde(flatten)]
    pub page: PageRequest,
}

async fn list_medicine_batches(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(medicine_id): Path<Uuid>,
    Query(params): Query<ListBatches>,
) -> ApiResult<Json<ApiResponse<Paginated<MedicineBatch>>>> {
    require(&user, "school.medicines.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let rows: Vec<MedicineBatch> = sqlx::query_as::<_, MedicineBatch>(
        r#"SELECT id, tenant_id, medicine_id, batch_number, manufacturer, supplier, purchase_price, quantity, received_date, expiry_date, location_id, is_active, created_at
           FROM school.medicine_batches
           WHERE medicine_id = $1 AND tenant_id = $2
           ORDER BY expiry_date LIMIT $3 OFFSET $4"#,
    )
    .bind(medicine_id)
    .bind(user.tenant_id())
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.medicine_batches WHERE medicine_id = $1 AND tenant_id = $2",
    )
    .bind(medicine_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

#[derive(Deserialize)]
pub struct BulkBatchesQuery {
    /// Comma-separated medicine ids.
    pub medicine_ids: String,
}

/// Batches for many medicines in one request: the stock screen used to fan
/// out one HTTP request per medicine.
async fn list_batches_bulk(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<BulkBatchesQuery>,
) -> ApiResult<Json<ApiResponse<Vec<MedicineBatch>>>> {
    require(&user, "school.medicines.view")?;
    let ids: Vec<Uuid> = params
        .medicine_ids
        .split(',')
        .filter_map(|part| Uuid::parse_str(part.trim()).ok())
        .collect();
    if ids.is_empty() {
        return Err(ApiError::Validation("medicine_ids is required".into()));
    }
    if ids.len() > 200 {
        return Err(ApiError::Validation("at most 200 medicine ids".into()));
    }
    let rows: Vec<MedicineBatch> = sqlx::query_as::<_, MedicineBatch>(
        r#"SELECT id, tenant_id, medicine_id, batch_number, manufacturer, supplier, purchase_price, quantity, received_date, expiry_date, location_id, is_active, created_at
           FROM school.medicine_batches
           WHERE tenant_id = $1 AND medicine_id = ANY($2)
           ORDER BY medicine_id, expiry_date"#,
    )
    .bind(user.tenant_id())
    .bind(&ids)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_medicine_batch(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(medicine_id): Path<Uuid>,
    Json(body): Json<CreateMedicineBatch>,
) -> ApiResult<(StatusCode, Json<ApiResponse<MedicineBatch>>)> {
    require(&user, "school.medicines.manage")?;
    non_empty(&body.batch_number, "batch_number")?;
    if body.quantity < 0 {
        return Err(ApiError::Validation("quantity must be >= 0".into()));
    }

    let purchase_price = body.purchase_price.unwrap_or(Decimal::ZERO);
    let mut tx = db.begin().await.map_err(map_db_error)?;

    ensure_tenant_ref(
        &mut *tx,
        "SELECT EXISTS(SELECT 1 FROM school.medicines WHERE id = $1 AND tenant_id = $2)",
        user.tenant_id(),
        medicine_id,
        "medicine not found",
    )
    .await?;
    if let Some(location_id) = body.location_id {
        ensure_tenant_ref(
            &mut *tx,
            "SELECT EXISTS(SELECT 1 FROM school.inventory_locations WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            location_id,
            "location not found",
        )
        .await?;
    }

    let row = sqlx::query_as::<_, MedicineBatch>(
        r#"INSERT INTO school.medicine_batches
           (tenant_id, medicine_id, batch_number, manufacturer, supplier, purchase_price,
            quantity, received_date, expiry_date, location_id, is_active, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,now())
           RETURNING id, tenant_id, medicine_id, batch_number, manufacturer, supplier,
                     purchase_price, quantity, received_date, expiry_date, location_id, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(body.batch_number.trim())
    .bind(body.manufacturer.as_deref())
    .bind(body.supplier.as_deref())
    .bind(purchase_price)
    .bind(body.quantity)
    .bind(body.received_date)
    .bind(body.expiry_date)
    .bind(body.location_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a batch with this number already exists".into())
        }
        _ => map_db_error(e),
    })?;

    // The medicine_batches trigger maintains the stock balance (NULL
    // location = unassigned stock); read it for the ledger row.
    let location_id = body.location_id;
    let balance_after: i32 = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE medicine_id = $1 AND tenant_id = $2 AND location_id IS NOT DISTINCT FROM $3 FOR UPDATE",
    )
    .bind(medicine_id)
    .bind(user.tenant_id())
    .bind(location_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .unwrap_or(0);

    sqlx::query(
        r#"INSERT INTO school.stock_transactions
           (tenant_id, medicine_id, batch_id, location_id, transaction_type, quantity, balance_after,
            reference_type, reference_id, performed_by, performed_at, notes)
           VALUES ($1,$2,$3,$4,'receipt',$5,$6,'receipt',$7,$8,now(),NULL)"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(row.id)
    .bind(location_id)
    .bind(body.quantity)
    .bind(balance_after)
    .bind(row.id)
    .bind(user.user_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    tx.commit().await.map_err(map_db_error)?;

    emit_event(
        &db, user.tenant_id(), "medicine_batch", row.id, "medicine.stock.received",
        serde_json::json!({"medicine_id": medicine_id, "batch_id": row.id, "quantity": body.quantity}),
    ).await;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.medicine_batch.created",
        "medicine_batch",
        Some(row.id),
        serde_json::json!({"batch_number": row.batch_number, "quantity": row.quantity}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

// ---------------------------------------------------------- stock handlers

#[derive(Deserialize)]
pub struct ListBalances {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub medicine_id: Option<Uuid>,
    #[serde(default)]
    pub location_id: Option<Uuid>,
}

async fn list_stock_balances(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListBalances>,
) -> ApiResult<Json<ApiResponse<Paginated<StockBalance>>>> {
    require(&user, "school.stock.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let rows: Vec<StockBalance> = sqlx::query_as::<_, StockBalance>(
        r#"SELECT id, tenant_id, medicine_id, location_id, quantity, reserved, updated_at
           FROM school.stock_balances
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR medicine_id = $2) AND ($3::uuid IS NULL OR location_id = $3)
           ORDER BY medicine_id LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(params.medicine_id)
    .bind(params.location_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.stock_balances
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR medicine_id = $2) AND ($3::uuid IS NULL OR location_id = $3)"#,
    )
    .bind(user.tenant_id())
    .bind(params.medicine_id)
    .bind(params.location_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

#[derive(Deserialize)]
pub struct ListTransactions {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub medicine_id: Option<Uuid>,
}

async fn list_stock_transactions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListTransactions>,
) -> ApiResult<Json<ApiResponse<Paginated<StockTransaction>>>> {
    require(&user, "school.stock.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let rows: Vec<StockTransaction> = sqlx::query_as::<_, StockTransaction>(
        r#"SELECT id, tenant_id, medicine_id, batch_id, location_id, transaction_type, quantity, balance_after, reference_type, reference_id, performed_by, performed_at, notes
           FROM school.stock_transactions
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR medicine_id = $2)
           ORDER BY performed_at DESC LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(params.medicine_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.stock_transactions
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR medicine_id = $2)"#,
    )
    .bind(user.tenant_id())
    .bind(params.medicine_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn create_stock_receipt(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateStockReceipt>,
) -> ApiResult<(StatusCode, Json<ApiResponse<StockReceipt>>)> {
    require(&user, "school.stock.manage")?;
    non_empty_valid_quantity(body.quantity)?;

    let idem = body.idempotency_key.clone();
    if let Some(key) = &idem {
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM school.stock_receipts WHERE tenant_id = $1 AND idempotency_key = $2",
        )
        .bind(user.tenant_id())
        .bind(key)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        if existing.is_some() {
            return Err(ApiError::Conflict("idempotency key already used".into()));
        }
    }

    let unit_price = body.unit_price.unwrap_or(Decimal::ZERO);
    let medicine_id = body.medicine_id;
    let mut location_id = body.location_id;

    ensure_tenant_ref(
        &db,
        "SELECT EXISTS(SELECT 1 FROM school.medicines WHERE id = $1 AND tenant_id = $2)",
        user.tenant_id(),
        medicine_id,
        "medicine not found",
    )
    .await?;
    if let Some(lid) = location_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.inventory_locations WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            lid,
            "location not found",
        )
        .await?;
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;

    // A named batch is authoritative for the medicine and the location: the
    // medicine_batches trigger moves the balance at the batch's location.
    if let Some(bid) = body.batch_id {
        let batch: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(
            "SELECT medicine_id, location_id FROM school.medicine_batches WHERE id = $1 AND tenant_id = $2",
        )
        .bind(bid)
        .bind(user.tenant_id())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let (batch_medicine, batch_location) =
            batch.ok_or_else(|| ApiError::Validation("batch not found".into()))?;
        if batch_medicine != medicine_id {
            return Err(ApiError::Validation(
                "batch belongs to another medicine".into(),
            ));
        }
        if let Some(requested) = location_id
            && Some(requested) != batch_location
        {
            return Err(ApiError::Validation(
                "batch is stored at another location".into(),
            ));
        }
        location_id = batch_location;
    }

    // Get or create batch if not specified
    let batch_id = match body.batch_id {
        Some(bid) => Some(bid),
        None => {
            // A batch-less receipt tops up the medicine's auto batch (created
            // on the first receipt) - (tenant, medicine, batch_number) is
            // unique, and all three quantity stores must stay in agreement.
            let existing: Option<Uuid> = sqlx::query_scalar(
                r#"SELECT id FROM school.medicine_batches
                   WHERE tenant_id = $1 AND medicine_id = $2 AND batch_number = 'auto-batch'
                     AND location_id IS NOT DISTINCT FROM $3
                   ORDER BY created_at LIMIT 1
                   FOR UPDATE"#,
            )
            .bind(user.tenant_id())
            .bind(medicine_id)
            .bind(location_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_db_error)?;
            match existing {
                Some(bid) => {
                    sqlx::query(
                        "UPDATE school.medicine_batches SET quantity = quantity + $1 WHERE id = $2 AND tenant_id = $3",
                    )
                    .bind(body.quantity)
                    .bind(bid)
                    .bind(user.tenant_id())
                    .execute(&mut *tx)
                    .await
                    .map_err(map_db_error)?;
                    Some(bid)
                }
                None => {
                    let bid: Uuid = sqlx::query_scalar(
                        r#"INSERT INTO school.medicine_batches
                           (tenant_id, medicine_id, batch_number, quantity, received_date, expiry_date, location_id, is_active, created_at)
                           VALUES ($1,$2,'auto-batch',$4,CURRENT_DATE,CURRENT_DATE + interval '1 year',$3,true,now())
                           RETURNING id"#,
                    )
                    .bind(user.tenant_id())
                    .bind(medicine_id)
                    .bind(location_id)
                    .bind(body.quantity)
                    .fetch_one(&mut *tx)
                    .await
                    .map_err(map_db_error)?;
                    Some(bid)
                }
            }
        }
    };

    // A receipt into an existing batch tops that batch up.
    if body.batch_id.is_some()
        && let Some(bid) = batch_id
    {
        let updated = sqlx::query(
            "UPDATE school.medicine_batches SET quantity = quantity + $1 WHERE id = $2 AND tenant_id = $3 AND medicine_id = $4",
        )
        .bind(body.quantity)
        .bind(bid)
        .bind(user.tenant_id())
        .bind(medicine_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        if updated != 1 {
            return Err(ApiError::Validation(
                "batch not found for this medicine".into(),
            ));
        }
    }

    // The batch trigger maintains the balance; read it for the ledger row.
    let new_balance: i32 = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE medicine_id = $1 AND tenant_id = $2 AND location_id IS NOT DISTINCT FROM $3 FOR UPDATE",
    )
    .bind(medicine_id)
    .bind(user.tenant_id())
    .bind(location_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::Internal)?;

    // Insert receipt
    let row = sqlx::query_as::<_, StockReceipt>(
        r#"INSERT INTO school.stock_receipts
           (tenant_id, medicine_id, batch_id, location_id, quantity, unit_price, received_by,
            received_at, invoice_ref, notes, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8,$9,$10)
           RETURNING id, tenant_id, medicine_id, batch_id, location_id, quantity, unit_price,
                     received_by, received_at, invoice_ref, notes"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(batch_id)
    .bind(location_id)
    .bind(body.quantity)
    .bind(unit_price)
    .bind(user.user_id())
    .bind(body.invoice_ref.as_deref())
    .bind(body.notes.as_deref())
    .bind(idem.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("idempotency key already used".into())
        }
        _ => map_db_error(e),
    })?;

    // Stock transaction
    sqlx::query(
        r#"INSERT INTO school.stock_transactions
           (tenant_id, medicine_id, batch_id, location_id, transaction_type, quantity, balance_after,
            reference_type, reference_id, performed_by, performed_at, notes)
           VALUES ($1,$2,$3,$4,'receipt',$5,$6,'receipt',$7,$8,now(),$9)"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(batch_id)
    .bind(location_id)
    .bind(body.quantity)
    .bind(new_balance)
    .bind(row.id)
    .bind(user.user_id())
    .bind(body.notes.as_deref().unwrap_or(""))
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    tx.commit().await.map_err(map_db_error)?;

    emit_event(
        &db, user.tenant_id(), "stock_receipt", row.id, "medicine.stock.received",
        serde_json::json!({"medicine_id": medicine_id, "quantity": body.quantity, "balance_after": new_balance}),
    ).await;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.stock.received",
        "stock_receipt",
        Some(row.id),
        serde_json::json!({"medicine_id": medicine_id, "quantity": body.quantity}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn create_stock_issue(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateStockIssue>,
) -> ApiResult<(StatusCode, Json<ApiResponse<StockIssue>>)> {
    require(&user, "school.stock.manage")?;
    non_empty_valid_quantity(body.quantity)?;

    let idem = body.idempotency_key.clone();
    if let Some(key) = &idem {
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM school.stock_issues WHERE tenant_id = $1 AND idempotency_key = $2",
        )
        .bind(user.tenant_id())
        .bind(key)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        if existing.is_some() {
            return Err(ApiError::Conflict("idempotency key already used".into()));
        }
    }

    let medicine_id = body.medicine_id;
    let mut location_id = body.location_id;

    ensure_tenant_ref(
        &db,
        "SELECT EXISTS(SELECT 1 FROM school.medicines WHERE id = $1 AND tenant_id = $2)",
        user.tenant_id(),
        medicine_id,
        "medicine not found",
    )
    .await?;
    if let Some(lid) = location_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.inventory_locations WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            lid,
            "location not found",
        )
        .await?;
    }
    if let Some(student_id) = body.issued_to_student_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.students WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            student_id,
            "student not found",
        )
        .await?;
    }
    if let Some(op_case_id) = body.op_case_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.op_cases WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            op_case_id,
            "OP case not found",
        )
        .await?;
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;

    // A named batch is authoritative for the location; the balance locked
    // below is the one the batch trigger will move.
    if let Some(bid) = body.batch_id {
        let batch: Option<(Uuid, Option<Uuid>, bool)> = sqlx::query_as(
            "SELECT medicine_id, location_id, is_active FROM school.medicine_batches WHERE id = $1 AND tenant_id = $2",
        )
        .bind(bid)
        .bind(user.tenant_id())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let (batch_medicine, batch_location, is_active) = batch
            .ok_or_else(|| ApiError::Validation("batch not found for this medicine".into()))?;
        if batch_medicine != medicine_id || !is_active {
            return Err(ApiError::Validation(
                "batch not found for this medicine".into(),
            ));
        }
        if let Some(requested) = location_id
            && Some(requested) != batch_location
        {
            return Err(ApiError::Validation(
                "batch is stored at another location".into(),
            ));
        }
        location_id = batch_location;
    }

    // Lock stock balance row
    let current: Option<i32> = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE medicine_id = $1 AND tenant_id = $2 AND location_id IS NOT DISTINCT FROM $3 FOR UPDATE",
    )
    .bind(medicine_id)
    .bind(user.tenant_id())
    .bind(location_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let current_qty = current.unwrap_or(0);
    if current_qty < body.quantity {
        return Err(ApiError::Validation("insufficient stock".into()));
    }

    let new_balance = current_qty - body.quantity;

    // FEFO batch allocation: earliest-expiring batches are consumed first.
    let effective_batch_id: Option<Uuid> = match body.batch_id {
        Some(bid) => {
            let avail: Option<i32> = sqlx::query_scalar(
                "SELECT quantity FROM school.medicine_batches WHERE id = $1 AND tenant_id = $2 AND medicine_id = $3 AND is_active = true AND location_id IS NOT DISTINCT FROM $4 FOR UPDATE",
            )
            .bind(bid)
            .bind(user.tenant_id())
            .bind(medicine_id)
            .bind(location_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_db_error)?;
            let avail = avail
                .ok_or_else(|| ApiError::Validation("batch not found for this medicine".into()))?;
            if avail < body.quantity {
                return Err(ApiError::Validation("insufficient stock in batch".into()));
            }
            sqlx::query(
                "UPDATE school.medicine_batches SET quantity = quantity - $1 WHERE id = $2 AND tenant_id = $3",
            )
            .bind(body.quantity)
            .bind(bid)
            .bind(user.tenant_id())
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
            Some(bid)
        }
        None => {
            let batches: Vec<(Uuid, i32)> = sqlx::query_as(
                "SELECT id, quantity FROM school.medicine_batches \
                 WHERE medicine_id = $1 AND tenant_id = $2 AND is_active = true AND quantity > 0 \
                   AND location_id IS NOT DISTINCT FROM $3 \
                 ORDER BY expiry_date ASC, received_date ASC FOR UPDATE",
            )
            .bind(medicine_id)
            .bind(user.tenant_id())
            .bind(location_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(map_db_error)?;
            let mut remaining = body.quantity;
            let mut first: Option<Uuid> = None;
            for (bid, qty) in batches {
                if remaining <= 0 {
                    break;
                }
                let take = qty.min(remaining);
                sqlx::query(
                    "UPDATE school.medicine_batches SET quantity = quantity - $1 WHERE id = $2 AND tenant_id = $3",
                )
                .bind(take)
                .bind(bid)
                .bind(user.tenant_id())
                .execute(&mut *tx)
                .await
                .map_err(map_db_error)?;
                if first.is_none() {
                    first = Some(bid);
                }
                remaining -= take;
            }
            if remaining > 0 {
                return Err(ApiError::Validation(
                    "insufficient batch stock for this issue".into(),
                ));
            }
            first
        }
    };

    // The batch trigger has already moved the locked balance by the
    // allocated quantity; new_balance is its value at commit.

    // Insert issue
    let row = sqlx::query_as::<_, StockIssue>(
        r#"INSERT INTO school.stock_issues
           (tenant_id, medicine_id, batch_id, location_id, quantity, issued_to_student_id,
            issued_by, issued_at, op_case_id, notes, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8,$9,$10)
           RETURNING id, tenant_id, medicine_id, batch_id, location_id, quantity,
                     issued_to_student_id, issued_by, issued_at, op_case_id, notes"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(effective_batch_id)
    .bind(location_id)
    .bind(body.quantity)
    .bind(body.issued_to_student_id)
    .bind(user.user_id())
    .bind(body.op_case_id)
    .bind(body.notes.as_deref())
    .bind(idem.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("idempotency key already used".into())
        }
        _ => map_db_error(e),
    })?;

    // Stock transaction
    sqlx::query(
        r#"INSERT INTO school.stock_transactions
           (tenant_id, medicine_id, batch_id, location_id, transaction_type, quantity, balance_after,
            reference_type, reference_id, performed_by, performed_at, notes)
           VALUES ($1,$2,$3,$4,'issue',$5,$6,'issue',$7,$8,now(),$9)"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(effective_batch_id)
    .bind(location_id)
    .bind(-(body.quantity))
    .bind(new_balance)
    .bind(row.id)
    .bind(user.user_id())
    .bind(body.notes.as_deref().unwrap_or(""))
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    tx.commit().await.map_err(map_db_error)?;

    emit_event(
        &db, user.tenant_id(), "stock_issue", row.id, "medicine.stock.issued",
        serde_json::json!({"medicine_id": medicine_id, "quantity": body.quantity, "balance_after": new_balance}),
    ).await;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.stock.issued",
        "stock_issue",
        Some(row.id),
        serde_json::json!({"medicine_id": medicine_id, "quantity": body.quantity}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn create_stock_adjustment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateStockAdjustment>,
) -> ApiResult<(StatusCode, Json<ApiResponse<StockAdjustment>>)> {
    require(&user, "school.stock.manage")?;

    let idem = body.idempotency_key.clone();
    if let Some(key) = &idem {
        let existing: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM school.stock_adjustments WHERE tenant_id = $1 AND idempotency_key = $2",
        )
        .bind(user.tenant_id())
        .bind(key)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        if existing.is_some() {
            return Err(ApiError::Conflict("idempotency key already used".into()));
        }
    }

    let medicine_id = body.medicine_id;
    let mut location_id = body.location_id;

    ensure_tenant_ref(
        &db,
        "SELECT EXISTS(SELECT 1 FROM school.medicines WHERE id = $1 AND tenant_id = $2)",
        user.tenant_id(),
        medicine_id,
        "medicine not found",
    )
    .await?;
    if let Some(lid) = location_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.inventory_locations WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            lid,
            "location not found",
        )
        .await?;
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;

    // A named batch is authoritative for the location; the balance locked
    // below is the one the batch trigger will move.
    if let Some(batch_id) = body.batch_id {
        let batch: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(
            "SELECT medicine_id, location_id FROM school.medicine_batches WHERE id = $1 AND tenant_id = $2",
        )
        .bind(batch_id)
        .bind(user.tenant_id())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        let (batch_medicine, batch_location) =
            batch.ok_or_else(|| ApiError::Validation("batch not found".into()))?;
        if batch_medicine != medicine_id {
            return Err(ApiError::Validation(
                "batch belongs to another medicine".into(),
            ));
        }
        if let Some(requested) = location_id
            && Some(requested) != batch_location
        {
            return Err(ApiError::Validation(
                "batch is stored at another location".into(),
            ));
        }
        location_id = batch_location;
    }

    let current: Option<i32> = sqlx::query_scalar(
        "SELECT quantity FROM school.stock_balances WHERE medicine_id = $1 AND tenant_id = $2 AND location_id IS NOT DISTINCT FROM $3 FOR UPDATE",
    )
    .bind(medicine_id)
    .bind(user.tenant_id())
    .bind(location_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let current_qty = current.unwrap_or(0);

    if current_qty + body.quantity_delta < 0 {
        return Err(ApiError::Validation(
            "adjustment would result in negative stock".into(),
        ));
    }

    // A batch-attributed adjustment moves the batch and the trigger moves the
    // balance with it. An unattached adjustment moves only the balance (and
    // the ledger); reconciliation reports that batch/balance delta instead of
    // the database forbidding it.
    let new_balance = if let Some(batch_id) = body.batch_id {
        let updated = sqlx::query(
            "UPDATE school.medicine_batches SET quantity = quantity + $1 \
             WHERE id = $2 AND tenant_id = $3 AND medicine_id = $4 AND quantity + $1 >= 0",
        )
        .bind(body.quantity_delta)
        .bind(batch_id)
        .bind(user.tenant_id())
        .bind(medicine_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();
        if updated != 1 {
            return Err(ApiError::Validation(
                "batch not found or adjustment would make it negative".into(),
            ));
        }
        let balance: Option<i32> = sqlx::query_scalar(
            "SELECT quantity FROM school.stock_balances WHERE medicine_id = $1 AND tenant_id = $2 AND location_id IS NOT DISTINCT FROM $3 FOR UPDATE",
        )
        .bind(medicine_id)
        .bind(user.tenant_id())
        .bind(location_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;
        balance.unwrap_or(0)
    } else {
        match current {
            Some(_) => {
                sqlx::query(
                    "UPDATE school.stock_balances SET quantity = $1, updated_at = now() WHERE medicine_id = $2 AND tenant_id = $3 AND location_id IS NOT DISTINCT FROM $4",
                )
                .bind(current_qty + body.quantity_delta)
                .bind(medicine_id)
                .bind(user.tenant_id())
                .bind(location_id)
                .execute(&mut *tx)
                .await
                .map_err(map_db_error)?;
            }
            None => {
                if body.quantity_delta > 0 {
                    sqlx::query(
                        "INSERT INTO school.stock_balances (tenant_id, medicine_id, location_id, quantity, reserved, updated_at) VALUES ($1,$2,$3,$4,0,now())",
                    )
                    .bind(user.tenant_id())
                    .bind(medicine_id)
                    .bind(location_id)
                    .bind(body.quantity_delta)
                    .execute(&mut *tx)
                    .await
                    .map_err(map_db_error)?;
                } else {
                    return Err(ApiError::Validation("no stock balance exists".into()));
                }
            }
        }
        current_qty + body.quantity_delta
    };

    let row = sqlx::query_as::<_, StockAdjustment>(
        r#"INSERT INTO school.stock_adjustments
           (tenant_id, medicine_id, batch_id, location_id, quantity_delta, reason,
            adjusted_by, adjusted_at, notes, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8,$9)
           RETURNING id, tenant_id, medicine_id, batch_id, location_id, quantity_delta,
                     reason, adjusted_by, adjusted_at, notes"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(body.batch_id)
    .bind(location_id)
    .bind(body.quantity_delta)
    .bind(non_empty(&body.reason, "reason")?)
    .bind(user.user_id())
    .bind(body.notes.as_deref())
    .bind(idem.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("idempotency key already used".into())
        }
        _ => map_db_error(e),
    })?;

    // Stock transaction
    sqlx::query(
        r#"INSERT INTO school.stock_transactions
           (tenant_id, medicine_id, batch_id, location_id, transaction_type, quantity, balance_after,
            reference_type, reference_id, performed_by, performed_at, notes)
           VALUES ($1,$2,$3,$4,'adjustment',$5,$6,'adjustment',$7,$8,now(),$9)"#,
    )
    .bind(user.tenant_id())
    .bind(medicine_id)
    .bind(body.batch_id)
    .bind(location_id)
    .bind(body.quantity_delta)
    .bind(new_balance)
    .bind(row.id)
    .bind(user.user_id())
    .bind(body.notes.as_deref().unwrap_or(""))
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    tx.commit().await.map_err(map_db_error)?;

    emit_event(
        &db, user.tenant_id(), "stock_adjustment", row.id, "medicine.stock.issued",
        serde_json::json!({"medicine_id": medicine_id, "delta": body.quantity_delta, "balance_after": new_balance}),
    ).await;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.stock.adjusted",
        "stock_adjustment",
        Some(row.id),
        serde_json::json!({"medicine_id": medicine_id, "delta": body.quantity_delta}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

// ------------------------------ low stock and expiry alerts

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct LowStockRow {
    pub id: Uuid,
    pub name: String,
    pub min_stock_threshold: i32,
    pub quantity: i32,
    pub location_id: Option<Uuid>,
    pub location_name: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct ExpiryRow {
    pub id: Uuid,
    pub batch_number: String,
    pub medicine_name: String,
    pub expiry_date: NaiveDate,
    pub quantity: i32,
    pub location_id: Option<Uuid>,
}

async fn list_low_stock(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.stock.view")?;
    let rows: Vec<LowStockRow> = sqlx::query_as(
        "SELECT m.id, m.name, m.min_stock_threshold, sb.quantity, sb.location_id, l.name as location_name \
         FROM school.stock_balances sb \
         JOIN school.medicines m ON m.id = sb.medicine_id AND m.tenant_id = sb.tenant_id \
         LEFT JOIN school.inventory_locations l ON l.id = sb.location_id AND l.tenant_id = sb.tenant_id \
         WHERE sb.tenant_id = $1 AND sb.quantity <= m.min_stock_threshold AND m.is_active = true \
         ORDER BY m.name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(
        serde_json::json!({"low_stock": rows}),
    )))
}

async fn list_expiry_alerts(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.stock.view")?;
    let rows: Vec<ExpiryRow> = sqlx::query_as(
        "SELECT b.id, b.batch_number, m.name as medicine_name, b.expiry_date, b.quantity, b.location_id \
         FROM school.medicine_batches b \
         JOIN school.medicines m ON m.id = b.medicine_id AND m.tenant_id = b.tenant_id \
         WHERE b.tenant_id = $1 AND b.expiry_date <= CURRENT_DATE + interval '30 days' AND b.expiry_date >= CURRENT_DATE AND b.is_active = true \
         ORDER BY b.expiry_date",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(
        serde_json::json!({"expiring": rows}),
    )))
}

fn non_empty_valid_quantity(q: i32) -> ApiResult<()> {
    if q <= 0 {
        return Err(ApiError::Validation("quantity must be > 0".into()));
    }
    Ok(())
}

/// One reconciliation row: medicine id, location, name, balance quantity,
/// active batch sum and latest ledger balance.
type ReconciliationRow = (Uuid, Option<Uuid>, String, i32, i64, Option<i32>);

/// Read-only data-quality report: rows where the stock balance, the sum of
/// active batches and the latest ledger balance disagree. An adjustment made
/// without a batch legitimately leaves a batch/balance delta; anything else
/// is drift worth investigating.
async fn stock_reconciliation(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.stock.view")?;
    let rows: Vec<ReconciliationRow> = sqlx::query_as(
        r#"WITH batch AS (
               SELECT medicine_id, location_id, sum(quantity)::bigint AS qty
               FROM school.medicine_batches
               WHERE tenant_id = $1 AND is_active
               GROUP BY medicine_id, location_id
           ), ledger AS (
               SELECT DISTINCT ON (medicine_id, location_id)
                      medicine_id, location_id, balance_after
               FROM school.stock_transactions
               WHERE tenant_id = $1
               ORDER BY medicine_id, location_id, performed_at DESC
           )
           SELECT sb.medicine_id, sb.location_id, m.name, sb.quantity,
                  COALESCE(b.qty, 0), l.balance_after
           FROM school.stock_balances sb
           JOIN school.medicines m ON m.id = sb.medicine_id AND m.tenant_id = sb.tenant_id
           LEFT JOIN batch b
             ON b.medicine_id = sb.medicine_id
            AND b.location_id IS NOT DISTINCT FROM sb.location_id
           LEFT JOIN ledger l
             ON l.medicine_id = sb.medicine_id
            AND l.location_id IS NOT DISTINCT FROM sb.location_id
           WHERE sb.tenant_id = $1
             AND (sb.quantity <> COALESCE(b.qty, 0)
                  OR (l.balance_after IS NOT NULL AND sb.quantity <> l.balance_after))
           ORDER BY m.name"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "mismatch_count": rows.len(),
        "rows": rows
            .into_iter()
            .map(|(medicine_id, location_id, medicine_name, balance_quantity, batch_quantity, ledger_balance)| {
                serde_json::json!({
                    "medicine_id": medicine_id,
                    "medicine_name": medicine_name,
                    "location_id": location_id,
                    "balance_quantity": balance_quantity,
                    "batch_quantity": batch_quantity,
                    "ledger_balance": ledger_balance,
                })
            })
            .collect::<Vec<_>>(),
    }))))
}

// ---------------------------------------------------------------------- router
pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let _ = internal_token;

    Router::new()
        .route("/healthz", get(healthz))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/school-pharmacy/openapi.json",
            get(crate::openapi::serve),
        )
        // Medicines
        .route(
            "/api/v1/pharmacy/medicines",
            get(list_medicines).post(create_medicine),
        )
        .route(
            "/api/v1/pharmacy/medicines/{id}",
            get(get_medicine).patch(update_medicine),
        )
        .route(
            "/api/v1/pharmacy/medicines/{id}/batches",
            get(list_medicine_batches).post(create_medicine_batch),
        )
        // Bulk batch listing for the stock screen (one request, many medicines).
        .route("/api/v1/pharmacy/medicine-batches", get(list_batches_bulk))
        // Medicine categories
        .route(
            "/api/v1/pharmacy/medicines/categories",
            get(list_medicine_categories).post(create_medicine_category),
        )
        // Inventory locations
        .route(
            "/api/v1/pharmacy/inventory-locations",
            get(list_inventory_locations).post(create_inventory_location),
        )
        // Stock
        .route("/api/v1/pharmacy/stock", get(list_stock_balances))
        .route(
            "/api/v1/pharmacy/stock/transactions",
            get(list_stock_transactions),
        )
        .route(
            "/api/v1/pharmacy/stock/receipts",
            post(create_stock_receipt),
        )
        .route("/api/v1/pharmacy/stock/issues", post(create_stock_issue))
        .route(
            "/api/v1/pharmacy/stock/adjustments",
            post(create_stock_adjustment),
        )
        .route(
            "/api/v1/pharmacy/stock/reconciliation",
            get(stock_reconciliation),
        )
        // Alerts
        .route("/api/v1/pharmacy/stock/low-stock", get(list_low_stock))
        .route("/api/v1/pharmacy/stock/expiry", get(list_expiry_alerts))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(axum::extract::Extension(db))
        .layer(axum::extract::Extension(jwt))
}

// Inventory location handlers (defined after router but used above — Rust allows this)
async fn list_inventory_locations(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<InventoryLocation>>>> {
    require(&user, "school.medicines.view")?;
    let rows: Vec<InventoryLocation> = sqlx::query_as(
        "SELECT id, tenant_id, institution_id, name, code, description, is_active, created_at FROM school.inventory_locations WHERE tenant_id = $1 ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_inventory_location(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateInventoryLocation>,
) -> ApiResult<(StatusCode, Json<ApiResponse<InventoryLocation>>)> {
    require(&user, "school.medicines.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;

    if let Some(institution_id) = body.institution_id {
        ensure_tenant_ref(
            &db,
            "SELECT EXISTS(SELECT 1 FROM school.institutions WHERE id = $1 AND tenant_id = $2)",
            user.tenant_id(),
            institution_id,
            "institution not found",
        )
        .await?;
    }

    let row = sqlx::query_as::<_, InventoryLocation>(
        r#"INSERT INTO school.inventory_locations
           (tenant_id, institution_id, name, code, description, is_active, created_at)
           VALUES ($1,$2,$3,$4,$5,true,now())
           RETURNING id, tenant_id, institution_id, name, code, description, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.institution_id)
    .bind(body.name.trim())
    .bind(body.code.trim().to_uppercase())
    .bind(body.description.as_deref())
    .fetch_one(&db)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a location with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn healthz() -> StatusCode {
    StatusCode::OK
}

async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if hrms_database::health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\nhrms_db_pool_connections {size}\n# TYPE hrms_db_pool_idle gauge\nhrms_db_pool_idle {idle}\n"
    )
}
