use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use uuid::Uuid;

use super::dto::{DepartmentBucket, MonthBucket, StatusBucket, WorkforceAnalytics};
use crate::policy::is_manager_only;

pub(super) async fn workforce_analytics(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<WorkforceAnalytics>>> {
    require(&user, "employee.view")?;
    // Workforce aggregates are HR/manager data: elevated roles see the whole
    // tenant, manager-only users their reports (scoped below). A plain
    // employee holds employee.view for the directory but must not receive
    // tenant-wide headcount analytics.
    if !is_elevated(&user.0.roles) && !is_manager_only(&user.0.roles) {
        return Err(ApiError::Forbidden);
    }
    let scoped = is_manager_only(&user.0.roles);
    let my_id: Uuid = if scoped {
        sqlx::query_scalar("SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2")
            .bind(user.user_id())
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?
            .unwrap_or(Uuid::nil())
    } else {
        Uuid::nil()
    };
    let tenant = user.tenant_id();

    // Same row scope as the list endpoint: managers see their reports only.
    let by_status = sqlx::query_as::<_, StatusBucket>(
        r#"SELECT status, count(*)::bigint AS count
           FROM emp.employees
           WHERE tenant_id = $1 AND ($2::boolean = false OR manager_id = $3)
           GROUP BY status ORDER BY count DESC"#,
    )
    .bind(tenant)
    .bind(scoped)
    .bind(my_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let by_department = sqlx::query_as::<_, DepartmentBucket>(
        r#"SELECT department_id, count(*)::bigint AS count
           FROM emp.employees
           WHERE tenant_id = $1 AND ($2::boolean = false OR manager_id = $3)
           GROUP BY department_id ORDER BY count DESC"#,
    )
    .bind(tenant)
    .bind(scoped)
    .bind(my_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let monthly = sqlx::query_as::<_, MonthBucket>(
        r#"WITH scoped AS (
               SELECT joining_date FROM emp.employees
               WHERE tenant_id = $1 AND ($2::boolean = false OR manager_id = $3)
           ),
           bounds AS (
               SELECT (date_trunc('month', current_date) - interval '11 months')::date AS start
           ),
           months AS (
               SELECT generate_series((SELECT start FROM bounds), date_trunc('month', current_date)::date, interval '1 month')::date AS m
           ),
           joined AS (
               SELECT date_trunc('month', joining_date)::date AS m, count(*)::bigint AS joiners
               FROM scoped GROUP BY 1
           ),
           base AS (
               SELECT count(*)::bigint AS count FROM scoped, bounds WHERE joining_date < bounds.start
           )
           SELECT to_char(months.m, 'YYYY-MM') AS month,
                  coalesce(joined.joiners, 0)::bigint AS joiners,
                  ((SELECT count FROM base) + sum(coalesce(joined.joiners, 0)) OVER (ORDER BY months.m))::bigint AS headcount
           FROM months LEFT JOIN joined ON joined.m = months.m
           ORDER BY months.m"#,
    )
    .bind(tenant)
    .bind(scoped)
    .bind(my_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let total = by_status.iter().map(|bucket| bucket.count).sum();
    let new_joiners: i64 = sqlx::query_scalar(
        r#"SELECT count(*)::bigint FROM emp.employees
           WHERE tenant_id = $1 AND ($2::boolean = false OR manager_id = $3)
             AND joining_date >= current_date - 30"#,
    )
    .bind(tenant)
    .bind(scoped)
    .bind(my_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(WorkforceAnalytics {
        total,
        new_joiners,
        by_status,
        by_department,
        monthly,
    })))
}
