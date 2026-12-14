use axum::Json;
use axum::extract::{Extension, Query};
use hrms_common::{ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, is_manager_only, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub(super) struct SearchQuery {
    pub q: String,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SearchHit {
    pub id: Uuid,
    pub label: String,
    pub sub: String,
}

/// Tenant-scoped directory search across employees, departments and
/// companies. Employee hits obey the same row scope as the employee
/// directory (elevated = tenant, manager = self+reports, plain employee =
/// self only); departments and companies are directory data visible to
/// every employee.view holder, matching their list endpoints.
pub(super) async fn global_search(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<SearchQuery>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "employee.view")?;
    let q = query.q.trim().to_string();
    if q.len() < 2 {
        return Ok(Json(ApiResponse::new(serde_json::json!({
            "employees": [], "departments": [], "companies": []
        }))));
    }
    let tenant = user.tenant_id();
    let pattern = format!("%{q}%");

    let (mode, mine): (i32, Option<Uuid>) = if is_elevated(&user.0.roles) {
        (0, None)
    } else {
        let mine: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2",
        )
        .bind(user.user_id())
        .bind(tenant)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        (if is_manager_only(&user.0.roles) { 1 } else { 2 }, mine)
    };

    let employees = sqlx::query_as::<_, SearchHit>(
        r#"SELECT id,
                  first_name || ' ' || last_name AS label,
                  employee_number AS sub
           FROM emp.employees
           WHERE tenant_id = $1
             AND (first_name ILIKE $2 OR last_name ILIKE $2 OR employee_number ILIKE $2)
             AND ($3::integer = 0
                  OR ($3 = 1 AND (manager_id = $4 OR id = $4))
                  OR ($3 = 2 AND id = $4))
           ORDER BY last_name, first_name LIMIT 5"#,
    )
    .bind(tenant)
    .bind(&pattern)
    .bind(mode)
    .bind(mine)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let departments = sqlx::query_as::<_, SearchHit>(
        r#"SELECT id, name AS label, code AS sub
           FROM org.departments
           WHERE tenant_id = $1 AND (name ILIKE $2 OR code ILIKE $2)
           ORDER BY name LIMIT 5"#,
    )
    .bind(tenant)
    .bind(&pattern)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let companies = sqlx::query_as::<_, SearchHit>(
        r#"SELECT id, name AS label, country_code AS sub
           FROM org.companies
           WHERE tenant_id = $1 AND name ILIKE $2
           ORDER BY name LIMIT 5"#,
    )
    .bind(tenant)
    .bind(&pattern)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(serde_json::json!({
        "employees": employees,
        "departments": departments,
        "companies": companies,
    }))))
}
