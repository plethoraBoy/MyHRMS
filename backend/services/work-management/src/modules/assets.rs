use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct AssetRow {
    pub id: Uuid,
    pub asset_tag: String,
    pub name: String,
    pub category: String,
    pub serial_number: Option<String>,
    pub purchase_date: Option<NaiveDate>,
    pub purchase_cost: Option<Decimal>,
    pub currency: String,
    pub status: String,
    pub condition: String,
    pub notes: String,
    pub assigned_employee_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct AssignmentRow {
    pub id: Uuid,
    pub asset_id: Uuid,
    pub employee_id: Uuid,
    pub notes: String,
    pub assigned_at: DateTime<Utc>,
    pub returned_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AssetCreate {
    pub asset_tag: String,
    pub name: String,
    pub category: Option<String>,
    pub serial_number: Option<String>,
    pub purchase_date: Option<NaiveDate>,
    pub purchase_cost: Option<Decimal>,
    pub currency: Option<String>,
    pub condition: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AssetQuery {
    pub status: Option<String>,
    pub category: Option<String>,
    pub search: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct AssignBody {
    pub employee_id: Uuid,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AssetStatusBody {
    pub status: String,
}

const ASSET_SELECT: &str = r#"
    SELECT a.id, a.asset_tag, a.name, a.category, a.serial_number, a.purchase_date,
           a.purchase_cost, a.currency, a.status, a.condition, a.notes,
           aa.employee_id AS assigned_employee_id, a.created_at, a.updated_at
    FROM org.assets a
    LEFT JOIN org.asset_assignments aa
      ON aa.asset_id = a.id AND aa.returned_at IS NULL
    WHERE a.tenant_id = $1
"#;

pub(super) async fn create_asset(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<AssetCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AssetRow>>)> {
    require(&user, "asset.manage")?;
    let tag = non_empty(&body.asset_tag, "asset_tag")?.to_uppercase();
    if let Some(cost) = body.purchase_cost
        && cost < Decimal::ZERO
    {
        return Err(ApiError::Validation(
            "purchase_cost cannot be negative".into(),
        ));
    }
    let inserted: (Uuid,) = sqlx::query_as(
        r#"INSERT INTO org.assets
           (tenant_id, asset_tag, name, category, serial_number, purchase_date,
            purchase_cost, currency, condition, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(&tag)
    .bind(non_empty(&body.name, "name")?)
    .bind(body.category.unwrap_or_else(|| "equipment".into()))
    .bind(body.serial_number)
    .bind(body.purchase_date)
    .bind(body.purchase_cost)
    .bind(body.currency.unwrap_or_else(|| "INR".into()))
    .bind(body.condition.unwrap_or_else(|| "good".into()))
    .bind(body.notes.unwrap_or_default())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    let row = fetch_asset(&db, user.tenant_id(), inserted.0).await?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn fetch_asset(db: &Db, tenant_id: Uuid, id: Uuid) -> ApiResult<AssetRow> {
    sqlx::query_as::<_, AssetRow>(sqlx::AssertSqlSafe(format!("{ASSET_SELECT} AND a.id = $2")))
        .bind(tenant_id)
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)
}

pub(super) async fn list_assets(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<AssetQuery>,
) -> ApiResult<Json<ApiResponse<Vec<AssetRow>>>> {
    require(&user, "asset.view")?;
    let (page, per_page) = query.page.validated()?;
    let offset = (page - 1) * per_page;
    let rows = sqlx::query_as::<_, AssetRow>(sqlx::AssertSqlSafe(format!(
        "{ASSET_SELECT} \
         AND ($2::text IS NULL OR a.status = $2) \
         AND ($3::text IS NULL OR a.category = $3) \
         AND ($4::text IS NULL OR a.name ILIKE '%' || $4 || '%' OR a.asset_tag ILIKE '%' || $4 || '%') \
         ORDER BY a.created_at DESC LIMIT $5 OFFSET $6"
    )))
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(query.category)
    .bind(query.search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_asset(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<AssetRow>>> {
    require(&user, "asset.view")?;
    Ok(Json(ApiResponse::new(
        fetch_asset(&db, user.tenant_id(), id).await?,
    )))
}

pub(super) async fn assign_asset(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<AssignBody>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AssignmentRow>>)> {
    require(&user, "asset.manage")?;
    let employee_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.employee_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !employee_ok {
        return Err(ApiError::Validation(
            "employee not found in your tenant".into(),
        ));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM org.assets WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    match status.as_deref() {
        None => return Err(ApiError::NotFound),
        Some("available") => {}
        Some(other) => {
            return Err(ApiError::Conflict(format!(
                "asset is {other} and cannot be assigned"
            )));
        }
    }
    let row = sqlx::query_as::<_, AssignmentRow>(
        r#"INSERT INTO org.asset_assignments (tenant_id, asset_id, employee_id, notes)
           VALUES ($1,$2,$3,$4)
           RETURNING id, asset_id, employee_id, notes, assigned_at, returned_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.employee_id)
    .bind(body.notes.unwrap_or_default())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "UPDATE org.assets SET status = 'assigned', updated_at = now() WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn return_asset(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<AssetRow>>> {
    require(&user, "asset.manage")?;
    let updated = sqlx::query(
        r#"UPDATE org.asset_assignments SET returned_at = now(), returned_by = $3
           WHERE tenant_id = $1 AND asset_id = $2 AND returned_at IS NULL"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::Conflict("asset is not currently assigned".into()));
    }
    sqlx::query(
        "UPDATE org.assets SET status = 'available', updated_at = now() WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        fetch_asset(&db, user.tenant_id(), id).await?,
    )))
}

pub(super) async fn set_asset_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<AssetStatusBody>,
) -> ApiResult<Json<ApiResponse<AssetRow>>> {
    require(&user, "asset.manage")?;
    if !matches!(
        body.status.as_str(),
        "maintenance" | "retired" | "available"
    ) {
        return Err(ApiError::Validation(
            "status must be maintenance, retired or available".into(),
        ));
    }
    if body.status == "available" {
        let open: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM org.asset_assignments WHERE asset_id = $1 AND tenant_id = $2 AND returned_at IS NULL)",
        )
        .bind(id)
        .bind(user.tenant_id())
        .fetch_one(&db)
        .await
        .map_err(map_db_error)?;
        if open {
            return Err(ApiError::Conflict(
                "asset has an open assignment; return it first".into(),
            ));
        }
    }
    let updated = sqlx::query(
        "UPDATE org.assets SET status = $3, updated_at = now() WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(Json(ApiResponse::new(
        fetch_asset(&db, user.tenant_id(), id).await?,
    )))
}

pub(super) async fn list_asset_assignments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<AssignmentRow>>>> {
    require(&user, "asset.view")?;
    let _ = fetch_asset(&db, user.tenant_id(), id).await?;
    let rows = sqlx::query_as::<_, AssignmentRow>(
        r#"SELECT id, asset_id, employee_id, notes, assigned_at, returned_at
           FROM org.asset_assignments WHERE tenant_id = $1 AND asset_id = $2
           ORDER BY assigned_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Routes extracted from the organization service during consolidation;
/// identical paths/methods/handlers, layered like the other domain routers.
pub fn routes(db: hrms_database::Db, jwt: hrms_security::JwtConfig) -> axum::Router {
    let pools = hrms_database::TenantPools::new(db.clone(), 5);
    axum::Router::new()
        .route(
            "/api/v1/assets",
            axum::routing::post(create_asset).get(list_assets),
        )
        .route("/api/v1/assets/{id}", axum::routing::get(get_asset))
        .route(
            "/api/v1/assets/{id}/assign",
            axum::routing::post(assign_asset),
        )
        .route(
            "/api/v1/assets/{id}/return",
            axum::routing::post(return_asset),
        )
        .route(
            "/api/v1/assets/{id}/status",
            axum::routing::post(set_asset_status),
        )
        .route(
            "/api/v1/assets/{id}/assignments",
            axum::routing::get(list_asset_assignments),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(2 * 1024 * 1024))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(axum::Extension(db))
        .layer(axum::Extension(jwt))
        .layer(axum::Extension(pools))
}
