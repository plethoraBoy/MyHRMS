use axum::Json;
use axum::extract::{Extension, Path, Query};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{ListQuery, PayslipRow};
use super::{Clients, resolve_employee_id};

pub(super) async fn list_payslips(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<PayslipRow>>>> {
    require(&user, "payroll.view")?;
    let (_, per_page) = query.page.validated()?;
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    if !elevated && mine.is_none() {
        // A login with no linked employee record simply has no payslips yet;
        // the self-service tab shows its empty state instead of an error.
        return Ok(Json(ApiResponse::new(Vec::new())));
    }
    if let Some(requested) = query.employee_id
        && !elevated
        && mine != Some(requested)
    {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, PayslipRow>(
        r#"SELECT id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency, generated_at
           FROM payroll.payslips
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = $3)
             AND ($4::uuid IS NULL OR employee_id = $4)
           ORDER BY period_year DESC, period_month DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(elevated)
    .bind(mine)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_payslip(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "payroll.view")?;
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    let slip = sqlx::query_as::<_, PayslipRow>(
        r#"SELECT id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency, generated_at
           FROM payroll.payslips WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if !elevated && mine != Some(slip.employee_id) {
        return Err(ApiError::Forbidden);
    }
    let items: Vec<(String, String, String, Decimal)> = sqlx::query_as(
        r#"SELECT component_code, component_name, kind, amount FROM payroll.items
           WHERE tenant_id = $1 AND run_id = $2 AND employee_id = $3 ORDER BY kind, component_code"#,
    )
    .bind(user.tenant_id())
    .bind(slip.run_id)
    .bind(slip.employee_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "payslip": slip, "items": items }),
    )))
}
