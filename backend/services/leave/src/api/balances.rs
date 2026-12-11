use axum::Json;
use axum::extract::{Extension, Query};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};

use super::dto::{BalanceQuery, LeaveBalance};
use super::{Clients, resolve_employee_id};

pub(super) async fn list_balances(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<BalanceQuery>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveBalance>>>> {
    require(&user, "leave.apply")?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, tenant, user.user_id()).await;
    let target = match query.employee_id {
        Some(requested) => {
            if !elevated && mine != Some(requested) {
                return Err(ApiError::Forbidden);
            }
            Some(requested)
        }
        None if elevated => None,
        None => Some(mine.ok_or(ApiError::Validation(
            "no employee record is linked to your account".into(),
        ))?),
    };
    let rows = sqlx::query_as::<_, LeaveBalance>(
        r#"SELECT id, employee_id, leave_type_id, year, balance_days
           FROM leave.leave_balances
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR employee_id = $2)
             AND ($3::integer IS NULL OR year = $3)
           ORDER BY year DESC, employee_id LIMIT 200"#,
    )
    .bind(tenant)
    .bind(target)
    .bind(query.year)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
