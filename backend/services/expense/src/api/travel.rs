use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::dto::ListQuery;
use super::{Clients, resolve_employee_id, resolve_manager, scope};

#[derive(Debug, Serialize, FromRow)]
pub(super) struct TravelRow {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub purpose: String,
    pub destination: String,
    pub travel_start: NaiveDate,
    pub travel_end: NaiveDate,
    pub estimated_cost: Decimal,
    pub actual_cost: Option<Decimal>,
    pub currency: String,
    pub status: String,
    pub decision_note: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TravelCreate {
    pub purpose: String,
    pub destination: String,
    pub travel_start: NaiveDate,
    pub travel_end: NaiveDate,
    pub estimated_cost: Decimal,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TravelStatusBody {
    pub status: String,
    pub decision_note: Option<String>,
    pub actual_cost: Option<Decimal>,
}

fn can_transition(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("draft", "submitted")
            | ("draft", "cancelled")
            | ("submitted", "approved")
            | ("submitted", "rejected")
            | ("submitted", "cancelled")
            | ("approved", "completed")
            | ("approved", "cancelled")
    )
}

async fn load(db: &Db, tenant_id: Uuid, id: Uuid) -> ApiResult<TravelRow> {
    sqlx::query_as::<_, TravelRow>(
        r#"SELECT id, employee_id, purpose, destination, travel_start, travel_end,
                  estimated_cost, actual_cost, currency, status, decision_note, created_at
           FROM expense.travel_requests WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

pub(super) async fn create_travel(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<TravelCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<TravelRow>>)> {
    require(&user, "expense.submit")?;
    if body.travel_end < body.travel_start {
        return Err(ApiError::Validation(
            "travel_end cannot be before travel_start".into(),
        ));
    }
    if body.estimated_cost < Decimal::ZERO {
        return Err(ApiError::Validation(
            "estimated_cost cannot be negative".into(),
        ));
    }
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;
    let row = sqlx::query_as::<_, TravelRow>(
        r#"INSERT INTO expense.travel_requests
           (tenant_id, employee_id, purpose, destination, travel_start, travel_end, estimated_cost, currency)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, employee_id, purpose, destination, travel_start, travel_end,
                     estimated_cost, actual_cost, currency, status, decision_note, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(employee_id)
    .bind(non_empty(&body.purpose, "purpose")?)
    .bind(non_empty(&body.destination, "destination")?)
    .bind(body.travel_start)
    .bind(body.travel_end)
    .bind(body.estimated_cost)
    .bind(body.currency.unwrap_or_else(|| "INR".into()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_travel(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<TravelRow>>>> {
    require(&user, "expense.view")?;
    let (_, per_page) = query.page.validated()?;
    let scoped = scope(&clients, &user).await?;
    let ids = scoped.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, TravelRow>(
        r#"SELECT id, employee_id, purpose, destination, travel_start, travel_end,
                  estimated_cost, actual_cost, currency, status, decision_note, created_at
           FROM expense.travel_requests
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::text IS NULL OR status = $4)
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(scoped.is_none())
    .bind(&ids)
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_travel_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<TravelStatusBody>,
) -> ApiResult<Json<ApiResponse<TravelRow>>> {
    require(&user, "expense.view")?;
    let row = load(&db, user.tenant_id(), id).await?;
    if !can_transition(&row.status, &body.status) {
        return Err(ApiError::Conflict(format!(
            "cannot move travel request from {} to {}",
            row.status, body.status
        )));
    }
    let is_owner = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .is_some_and(|mine| mine == row.employee_id);
    let is_approver = is_elevated(&user.0.roles)
        || user.has("expense.approve")
            && resolve_manager(&clients, user.tenant_id(), row.employee_id)
                .await
                .is_some_and(|manager_user| manager_user == user.user_id());
    match body.status.as_str() {
        // No break-glass: the traveller must not approve/reject their own request.
        "approved" | "rejected" if is_owner => return Err(ApiError::Forbidden),
        "approved" | "rejected" if !is_approver => return Err(ApiError::Forbidden),
        // Completing records the trip's actual cost: the traveller owns those
        // numbers, an approver may also close it out on their behalf.
        // Approval itself stays approver-only.
        "completed" if !is_owner && !is_approver => return Err(ApiError::Forbidden),
        "submitted" | "cancelled" if !is_owner && !is_approver => {
            return Err(ApiError::Forbidden);
        }
        _ => {}
    }
    if body.status == "completed" && body.actual_cost.is_none_or(|cost| cost < Decimal::ZERO) {
        return Err(ApiError::Validation(
            "actual_cost (non-negative) is required to complete a trip".into(),
        ));
    }
    // Compare-and-set on the status we validated so concurrent transitions
    // cannot overwrite each other (e.g. completed then cancelled).
    let updated = sqlx::query(
        r#"UPDATE expense.travel_requests
           SET status = $3,
               decision_note = COALESCE($4, decision_note),
               actual_cost = COALESCE($5, actual_cost),
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = $6"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .bind(body.decision_note)
    .bind(body.actual_cost)
    .bind(&row.status)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::Conflict(
            "travel request changed meanwhile; reload".into(),
        ));
    }
    Ok(Json(ApiResponse::new(
        load(&db, user.tenant_id(), id).await?,
    )))
}
