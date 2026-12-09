use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, InternalAuth, InternalToken, JwtConfig, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::policy::is_manager_only;

#[derive(Debug, Deserialize)]
struct CreateEmployeeRequest {
    employee_number: String,
    first_name: String,
    middle_name: Option<String>,
    last_name: String,
    date_of_birth: Option<NaiveDate>,
    joining_date: NaiveDate,
    employment_type: Option<String>,
    designation: String,
    company_id: Uuid,
    department_id: Option<Uuid>,
    manager_id: Option<Uuid>,
    account_email: Option<String>,
    account_password: Option<String>,
    account_roles: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct StatusRequest {
    status: String,
    reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TransferRequest {
    department_id: Option<Uuid>,
    company_id: Option<Uuid>,
    manager_id: Option<Uuid>,
    effective_from: NaiveDate,
}

#[derive(Debug, Deserialize)]
struct EmployeeQuery {
    status: Option<String>,
    department_id: Option<Uuid>,
    search: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Serialize, FromRow)]
struct StatusBucket {
    status: String,
    count: i64,
}

#[derive(Debug, Serialize, FromRow)]
struct DepartmentBucket {
    department_id: Option<Uuid>,
    count: i64,
}

#[derive(Debug, Serialize, FromRow)]
struct MonthBucket {
    month: String,
    joiners: i64,
    headcount: i64,
}

#[derive(Debug, Serialize)]
struct WorkforceAnalytics {
    total: i64,
    new_joiners: i64,
    by_status: Vec<StatusBucket>,
    by_department: Vec<DepartmentBucket>,
    monthly: Vec<MonthBucket>,
}

#[derive(Debug, Deserialize)]
struct InternalTenant {
    tenant_id: Uuid,
}

#[derive(Debug, Serialize, FromRow, Clone)]
struct Employee {
    id: Uuid,
    tenant_id: Uuid,
    user_id: Option<Uuid>,
    employee_number: String,
    first_name: String,
    middle_name: Option<String>,
    last_name: String,
    date_of_birth: Option<NaiveDate>,
    joining_date: NaiveDate,
    employment_type: String,
    status: String,
    designation: String,
    company_id: Uuid,
    department_id: Option<Uuid>,
    manager_id: Option<Uuid>,
    created_at: DateTime<Utc>,
}

#[derive(Clone)]
struct Clients {
    auth_url: String,
    org_url: String,
    internal_token: String,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let clients = Clients {
        auth_url: std::env::var("AUTH_URL").unwrap_or_else(|_| "http://auth:8081".into()),
        org_url: std::env::var("ORG_URL").unwrap_or_else(|_| "http://organization:8082".into()),
        internal_token,
    };
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/employees/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/employees",
            post(create_employee).get(list_employees),
        )
        .route("/api/v1/employees/analytics", get(workforce_analytics))
        .route("/api/v1/employees/{id}", get(get_employee))
        .route("/api/v1/employees/{id}/status", patch(update_status))
        .route("/api/v1/employees/{id}/transfer", patch(transfer))
        .route("/internal/employees/{id}", get(internal_employee))
        .route("/internal/employees", get(internal_list))
        .route(
            "/internal/employees/by-user/{user_id}",
            get(internal_by_user),
        )
        .route("/internal/employees/{id}/manager", get(internal_manager))
        .route("/internal/employees/{id}/reports", get(internal_reports))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(clients.internal_token.clone())))
        .layer(Extension(clients))
}

/// Prometheus-style pool/database metrics for observability dashboards.
async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\\nhrms_db_pool_connections {size}\\n# TYPE hrms_db_pool_idle gauge\\nhrms_db_pool_idle {idle}\\n"
    )
}

async fn openapi_docs() -> Json<serde_json::Value> {
    crate::openapi::handle(crate::openapi::spec(
        "employee",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/employees",
            "/api/v1/employees/analytics",
            "/api/v1/employees/{id}",
            "/api/v1/employees/{id}/status",
            "/api/v1/employees/{id}/transfer",
        ],
    ))
    .await
}
async fn healthz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}
async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn create_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<CreateEmployeeRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Employee>>)> {
    require(&user, "employee.create")?;
    let number = non_empty(&body.employee_number, "employee_number")?;
    let first = non_empty(&body.first_name, "first_name")?;
    let last = non_empty(&body.last_name, "last_name")?;
    let designation = non_empty(&body.designation, "designation")?;
    if body.joining_date > chrono::Utc::now().date_naive() {
        return Err(ApiError::Validation(
            "joining_date cannot be in the future".into(),
        ));
    }
    if let Some(dob) = body.date_of_birth
        && dob >= body.joining_date
    {
        return Err(ApiError::Validation(
            "date_of_birth must precede joining_date".into(),
        ));
    }

    // Validate the company across the organization service boundary.
    let client = reqwest::Client::new();
    let company = client
        .get(format!(
            "{}/internal/companies/{}?tenant_id={}",
            clients.org_url,
            body.company_id,
            user.tenant_id()
        ))
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    if !company.status().is_success() {
        return Err(ApiError::Validation(
            "company not found in your tenant".into(),
        ));
    }
    if let Some(manager) = body.manager_id {
        let found: Option<Uuid> =
            sqlx::query_scalar("SELECT id FROM emp.employees WHERE id = $1 AND tenant_id = $2")
                .bind(manager)
                .bind(user.tenant_id())
                .fetch_optional(&db)
                .await
                .map_err(map_db_error)?;
        if found.is_none() {
            return Err(ApiError::Validation(
                "manager not found in your tenant".into(),
            ));
        }
    }
    if let Some(dept) = body.department_id {
        let found: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM org.departments WHERE id = $1 AND tenant_id = $2 AND company_id = $3",
        )
        .bind(dept)
        .bind(user.tenant_id())
        .bind(body.company_id)
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        if found.is_none() {
            return Err(ApiError::Validation(
                "department not found in this company".into(),
            ));
        }
    }

    // shortcut: if the following employee insert fails, the provisioned login user
    // remains orphaned; add a compensating delete when user provisioning is transactional.
    let mut user_id = None;
    if let Some(email) = body.account_email {
        let password = body.account_password.ok_or_else(|| {
            ApiError::Validation("account_password is required with account_email".into())
        })?;
        let roles = body
            .account_roles
            .unwrap_or_else(|| vec!["employee".into()]);
        let created = client
            .post(format!("{}/internal/users", clients.auth_url))
            .header("x-internal-token", &clients.internal_token)
            .json(&serde_json::json!({
                "tenant_id": user.tenant_id(),
                "email": email,
                "full_name": format!("{} {}", first, last),
                "password": password,
                "roles": roles,
            }))
            .send()
            .await
            .map_err(|_| ApiError::Internal)?;
        if !created.status().is_success() {
            return Err(if created.status() == StatusCode::CONFLICT {
                ApiError::Conflict("account email already exists".into())
            } else {
                ApiError::Validation(
                    "account creation failed: check email and password length".into(),
                )
            });
        }
        let payload: ApiResponse<serde_json::Value> =
            created.json().await.map_err(|_| ApiError::Internal)?;
        user_id = Some(
            Uuid::parse_str(payload.data["user_id"].as_str().unwrap_or(""))
                .map_err(|_| ApiError::Internal)?,
        );
    }

    let row = sqlx::query_as::<_, Employee>(
        r#"INSERT INTO emp.employees
           (tenant_id, user_id, employee_number, first_name, middle_name, last_name,
            date_of_birth, joining_date, employment_type, designation, company_id,
            department_id, manager_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING id, tenant_id, user_id, employee_number, first_name, middle_name,
                     last_name, date_of_birth, joining_date, employment_type, status,
                     designation, company_id, department_id, manager_id, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(user_id)
    .bind(number)
    .bind(first)
    .bind(body.middle_name)
    .bind(last)
    .bind(body.date_of_birth)
    .bind(body.joining_date)
    .bind(body.employment_type.unwrap_or_else(|| "full_time".into()))
    .bind(designation)
    .bind(body.company_id)
    .bind(body.department_id)
    .bind(body.manager_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let mut tx = db.begin().await.map_err(db_error)?;
    record_history(&mut *tx, &row, "create", body.joining_date).await?;
    enqueue_event(
        &mut *tx,
        row.tenant_id,
        "employee",
        row.id,
        "employee.created",
        serde_json::json!({ "employee_id": row.id, "number": row.employee_number }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(db_error)?;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_employees(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<EmployeeQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Employee>>>> {
    require(&user, "employee.view")?;
    let (_, per_page) = query.page.validated()?;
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
    let rows = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR department_id = $3)
             AND ($4::text IS NULL OR first_name || ' ' || last_name ILIKE '%' || $4 || '%'
                  OR employee_number ILIKE '%' || $4 || '%')
             AND ($5::boolean = false OR manager_id = $6)
           ORDER BY employee_number LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(query.department_id)
    .bind(query.search)
    .bind(scoped)
    .bind(my_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn workforce_analytics(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<WorkforceAnalytics>>> {
    require(&user, "employee.view")?;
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

async fn get_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    require(&user, "employee.view")?;
    let row = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if is_manager_only(&user.0.roles) {
        let mine: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2",
        )
        .bind(user.user_id())
        .bind(user.tenant_id())
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        if row.manager_id != mine {
            return Err(ApiError::Forbidden);
        }
    }
    Ok(Json(ApiResponse::new(row)))
}

async fn update_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusRequest>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    require(&user, "employee.status.manage")?;
    const ALLOWED: [&str; 4] = ["active", "probation", "suspended", "terminated"];
    if !ALLOWED.contains(&body.status.as_str()) {
        return Err(ApiError::Validation("invalid employment status".into()));
    }
    let mut tx = db.begin().await.map_err(db_error)?;
    let before: Option<Employee> = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let before = before.ok_or(ApiError::NotFound)?;
    let after = sqlx::query_as::<_, Employee>(
        r#"UPDATE emp.employees SET status = $3 WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, user_id, employee_number, first_name, middle_name,
                     last_name, date_of_birth, joining_date, employment_type, status,
                     designation, company_id, department_id, manager_id, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let snapshot = serde_json::json!({
        "before_status": before.status,
        "after_status": after.status,
        "reason": body.reason,
        "actor_id": user.user_id(),
    });
    sqlx::query(
        r#"INSERT INTO emp.employment_history (tenant_id, employee_id, change_type, snapshot)
           VALUES ($1, $2, 'status', $3)"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(snapshot)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "employee",
        id,
        "employee.status_changed",
        serde_json::json!({ "status": after.status }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(ApiResponse::new(after)))
}

/// Effective-dated change: the old employment record is preserved as history,
/// never overwritten in place.
async fn transfer(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<TransferRequest>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    require(&user, "employee.update")?;
    let mut tx = db.begin().await.map_err(db_error)?;
    let before: Option<Employee> = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let before = before.ok_or(ApiError::NotFound)?;
    let after = sqlx::query_as::<_, Employee>(
        r#"UPDATE emp.employees
           SET company_id = COALESCE($3, company_id),
               department_id = COALESCE($4, department_id),
               manager_id = COALESCE($5, manager_id)
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, user_id, employee_number, first_name, middle_name,
                     last_name, date_of_birth, joining_date, employment_type, status,
                     designation, company_id, department_id, manager_id, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(body.company_id)
    .bind(body.department_id)
    .bind(body.manager_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        r#"INSERT INTO emp.employment_history
           (tenant_id, employee_id, change_type, snapshot, effective_from)
           VALUES ($1, $2, 'transfer', $3, $4)"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(serde_json::json!({
        "before": { "company_id": before.company_id, "department_id": before.department_id,
                    "manager_id": before.manager_id },
        "after": { "company_id": after.company_id, "department_id": after.department_id,
                   "manager_id": after.manager_id },
    }))
    .bind(body.effective_from)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(ApiResponse::new(after)))
}

async fn record_history<'e, E>(tx: E, row: &Employee, kind: &str, date: NaiveDate) -> ApiResult<()>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        r#"INSERT INTO emp.employment_history
           (tenant_id, employee_id, change_type, snapshot, effective_from)
           VALUES ($1, $2, $3, $4, $5)"#,
    )
    .bind(row.tenant_id)
    .bind(row.id)
    .bind(kind)
    .bind(serde_json::to_value(row).map_err(|_| ApiError::Internal)?)
    .bind(date)
    .execute(tx)
    .await
    .map_err(map_db_error)?;
    Ok(())
}

async fn internal_employee(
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

async fn internal_by_user(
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

async fn internal_manager(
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
async fn internal_list(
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
async fn internal_reports(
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

fn db_error(e: sqlx::Error) -> ApiError {
    map_db_error(e)
}
