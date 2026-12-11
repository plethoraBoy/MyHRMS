use axum::Json;
use axum::extract::{Extension, Path, Query};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::InternalAuth;
use uuid::Uuid;

use super::dto::{Employee, InternalTenant};

pub(super) async fn internal_employee(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Query(tenant): Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    // Internal callers pass the tenant explicitly; resolve that tenant's database.
    let db = hrms_database::pool_for_tenant(&db, tenant.tenant_id, 5).await?;
    let row = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant.tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "id": row.id, "tenant_id": row.tenant_id, "user_id": row.user_id,
        "manager_id": row.manager_id, "status": row.status,
        "first_name": row.first_name, "last_name": row.last_name,
    }))))
}

pub(super) async fn internal_by_user(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(user_id): Path<Uuid>,
    Query(tenant): Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    // Internal callers pass the tenant explicitly; resolve that tenant's database.
    let db = hrms_database::pool_for_tenant(&db, tenant.tenant_id, 5).await?;
    let row = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE user_id = $1 AND tenant_id = $2"#,
    )
    .bind(user_id)
    .bind(tenant.tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "id": row.id, "tenant_id": row.tenant_id, "user_id": row.user_id,
        "manager_id": row.manager_id, "status": row.status,
    }))))
}

pub(super) async fn internal_manager(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Query(tenant): Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    // Internal callers pass the tenant explicitly; resolve that tenant's database.
    let db = hrms_database::pool_for_tenant(&db, tenant.tenant_id, 5).await?;
    let result: Option<(Uuid, Option<Uuid>)> = sqlx::query_as(
        r#"SELECT m.id, m.user_id FROM emp.employees e
           JOIN emp.employees m ON m.id = e.manager_id
           WHERE e.id = $1 AND e.tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant.tenant_id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (manager_id, manager_user_id) = result.ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "manager_id": manager_id, "manager_user_id": manager_user_id,
    }))))
}

/// Roster for consumers such as payroll: id + status only, no personal data.
pub(super) async fn internal_list(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Query(tenant): Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    // Internal callers pass the tenant explicitly; resolve that tenant's database.
    let db = hrms_database::pool_for_tenant(&db, tenant.tenant_id, 5).await?;
    let rows: Vec<(Uuid, String)> =
        sqlx::query_as("SELECT id, status FROM emp.employees WHERE tenant_id = $1")
            .bind(tenant.tenant_id)
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        rows.into_iter()
            .map(|(id, status)| serde_json::json!({ "id": id, "status": status }))
            .collect(),
    )))
}

/// Direct reports of an employee, used by the leave service to scope a
/// manager's approval queue without sharing its database.
pub(super) async fn internal_reports(
    _auth: InternalAuth,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Query(tenant): Query<InternalTenant>,
) -> ApiResult<Json<ApiResponse<Vec<Uuid>>>> {
    // Internal callers pass the tenant explicitly; resolve that tenant's database.
    let db = hrms_database::pool_for_tenant(&db, tenant.tenant_id, 5).await?;
    let ids: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM emp.employees WHERE manager_id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(tenant.tenant_id)
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(ids)))
}
