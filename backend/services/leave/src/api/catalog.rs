use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};

use super::dto::LeaveType;

pub(super) async fn list_types(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveType>>>> {
    require(&user, "employee.view")?;
    let rows = sqlx::query_as::<_, LeaveType>(
        r#"SELECT id, code, name, accrual_per_year, requires_approval, carry_forward_max_days
           FROM leave.leave_types
           WHERE tenant_id IS NULL OR tenant_id = $1 ORDER BY code"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
