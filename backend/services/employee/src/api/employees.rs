use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::NaiveDate;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use uuid::Uuid;

use super::Clients;
use super::dto::{
    CreateEmployeeRequest, Employee, EmployeeDocumentRow, EmployeeQuery, HistoryRow,
    SeparationRequest, StatusRequest, TransferRequest, UpdateEmployeeRequest,
};
use crate::policy::is_manager_only;

/// Best-effort compensation: remove a login account provisioned for an
/// employee create that ultimately failed. Failures are logged, never hidden.
pub(super) async fn compensate_login(clients: &Clients, user_id: Option<Uuid>, tenant_id: Uuid) {
    let Some(uid) = user_id else { return };
    let result = clients
        .http
        .delete(format!(
            "{}/internal/users/{}?tenant_id={}",
            clients.auth_url, uid, tenant_id
        ))
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await;
    match result {
        Ok(response) if response.status().is_success() => {}
        Ok(response) => {
            tracing::warn!(user_id = %uid, status = %response.status(), "login compensation delete rejected")
        }
        Err(e) => tracing::warn!(error = %e, user_id = %uid, "login compensation delete failed"),
    }
}

pub(super) struct ValidatedEmployee {
    pub employee_number: String,
    pub first_name: String,
    pub last_name: String,
    pub designation: String,
}

pub(super) fn validate_employee_input(
    body: &CreateEmployeeRequest,
) -> ApiResult<ValidatedEmployee> {
    let employee_number = non_empty(&body.employee_number, "employee_number")?;
    let first_name = non_empty(&body.first_name, "first_name")?;
    let last_name = non_empty(&body.last_name, "last_name")?;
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
    Ok(ValidatedEmployee {
        employee_number,
        first_name,
        last_name,
        designation,
    })
}

pub(super) async fn ensure_company_in_tenant(
    client: &reqwest::Client,
    clients: &Clients,
    tenant_id: Uuid,
    company_id: Uuid,
) -> ApiResult<()> {
    let company = client
        .get(format!(
            "{}/internal/companies/{}?tenant_id={}",
            clients.org_url, company_id, tenant_id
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
    Ok(())
}

pub(super) async fn fetch_max_employees(
    client: &reqwest::Client,
    clients: &Clients,
    tenant_id: Uuid,
) -> ApiResult<Option<i64>> {
    let limits_response = client
        .get(format!(
            "{}/internal/tenant-limits?tenant_id={}",
            clients.org_url, tenant_id
        ))
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    // The limit itself is enforced atomically at INSERT time below (advisory
    // lock + conditional insert in one transaction); here we only read the
    // configured cap. A separate count-then-insert check would race under
    // concurrent creates.
    if limits_response.status().is_success() {
        match limits_response
            .json::<ApiResponse<serde_json::Value>>()
            .await
        {
            Ok(payload) => Ok(payload.data["limits"]["max_employees"].as_i64()),
            Err(_) => Ok(None),
        }
    } else {
        Ok(None)
    }
}

pub(super) async fn provision_login(
    client: &reqwest::Client,
    clients: &Clients,
    tenant_id: Uuid,
    body: &CreateEmployeeRequest,
    first_name: &str,
    last_name: &str,
) -> ApiResult<Option<Uuid>> {
    let Some(email) = body.account_email.as_deref() else {
        return Ok(None);
    };
    let password = body.account_password.as_deref().ok_or_else(|| {
        ApiError::Validation("account_password is required with account_email".into())
    })?;
    let roles = body
        .account_roles
        .clone()
        .unwrap_or_else(|| vec!["employee".into()]);
    let created = client
        .post(format!("{}/internal/users", clients.auth_url))
        .header("x-internal-token", &clients.internal_token)
        .json(&serde_json::json!({
            "tenant_id": tenant_id,
            "email": email,
            "full_name": format!("{first_name} {last_name}"),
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
            ApiError::Validation("account creation failed: check email and password length".into())
        });
    }
    let payload: ApiResponse<serde_json::Value> =
        created.json().await.map_err(|_| ApiError::Internal)?;
    let user_id = Uuid::parse_str(payload.data["user_id"].as_str().unwrap_or(""))
        .map_err(|_| ApiError::Internal)?;
    Ok(Some(user_id))
}

pub(super) async fn create_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<CreateEmployeeRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Employee>>)> {
    require(&user, "employee.create")?;
    let validated = validate_employee_input(&body)?;
    let number = validated.employee_number;
    let first = validated.first_name;
    let last = validated.last_name;
    let designation = validated.designation;
    let tenant_id = user.tenant_id();

    // The company validation and seat-cap read are independent, so run them
    // concurrently on the shared HTTP client instead of serially with a
    // throwaway client each. This cuts the pre-transaction round-trips from
    // two sequential HTTP calls to one parallel step.
    let company_id = body.company_id;
    let (company_ok, max_employees) = tokio::join!(
        ensure_company_in_tenant(&clients.http, &clients, tenant_id, company_id),
        fetch_max_employees(&clients.http, &clients, tenant_id),
    );
    company_ok?;
    let max_employees: Option<i64> = max_employees?;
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

    // The login account is provisioned before the employee row (two databases,
    // no shared transaction), so every failure below compensates by deleting it.
    let mut user_id = None;
    if let Some(uid) =
        provision_login(&clients.http, &clients, tenant_id, &body, &first, &last).await?
    {
        user_id = Some(uid);
    }

    // One transaction for the row, its history and the domain event. The
    // per-tenant advisory lock serializes seat-limit checks so concurrent
    // creates cannot both pass the cap; any failure rolls the row back and
    // the provisioned login is compensated.
    let mut tx = db.begin().await.map_err(map_db_error)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("emp_seats:{}", user.tenant_id()))
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    let inserted = sqlx::query_as::<_, Employee>(
        r#"INSERT INTO emp.employees
           (tenant_id, user_id, employee_number, first_name, middle_name, last_name,
            date_of_birth, joining_date, employment_type, designation, company_id,
            department_id, manager_id)
           SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13
           WHERE $14::bigint IS NULL
              OR (SELECT count(*) FROM emp.employees
                  WHERE tenant_id = $1 AND status IN ('active', 'probation')) < $14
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
    .bind(max_employees)
    .fetch_optional(&mut *tx)
    .await;
    let row = match inserted {
        Ok(Some(row)) => row,
        Ok(None) => {
            // Conditional insert produced no row: the plan seat cap is reached.
            drop(tx);
            compensate_login(&clients, user_id, user.tenant_id()).await;
            return Err(ApiError::Conflict(
                "employee limit reached for this plan; upgrade the subscription to add more".into(),
            ));
        }
        Err(e) => {
            drop(tx);
            compensate_login(&clients, user_id, user.tenant_id()).await;
            return Err(map_db_error(e));
        }
    };

    let persisted = async {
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
        tx.commit().await.map_err(map_db_error)?;
        Ok::<(), ApiError>(())
    }
    .await;
    if let Err(e) = persisted {
        // The transaction rolled back (or failed to commit): no orphan row
        // survives, so only the login account needs compensation.
        compensate_login(&clients, user_id, user.tenant_id()).await;
        return Err(e);
    }

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_employees(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<EmployeeQuery>,
) -> ApiResult<Json<ApiResponse<Vec<Employee>>>> {
    require(&user, "employee.view")?;
    let (_, per_page) = query.page.validated()?;
    // Scope mode: 0 = tenant-wide (elevated), 1 = own record + direct
    // reports (manager-only), 2 = own record only (plain employee).
    let (mode, my_id): (i32, Uuid) = if is_elevated(&user.0.roles) {
        (0, Uuid::nil())
    } else {
        let mine = sqlx::query_scalar(
            "SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2",
        )
        .bind(user.user_id())
        .bind(user.tenant_id())
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .unwrap_or(Uuid::nil());
        (if is_manager_only(&user.0.roles) { 1 } else { 2 }, mine)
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
             AND ($5::integer = 0
                  OR ($5 = 1 AND (manager_id = $6 OR id = $6))
                  OR ($5 = 2 AND id = $6))
           ORDER BY employee_number LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(query.status)
    .bind(query.department_id)
    .bind(query.search)
    .bind(mode)
    .bind(my_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Tenant-scoped employee load shared by the detail, employment, history and
/// documents reads. Manager-only callers see their own record and their
/// direct reports; everyone else with employee.view sees the tenant record.
pub(super) async fn fetch_scoped(db: &Db, user: &AuthUser, id: Uuid) -> ApiResult<Employee> {
    require(user, "employee.view")?;
    let row = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    ensure_object_scope(db, user, &row).await?;
    Ok(row)
}

/// Defense-in-depth object scope for a tenant-scoped employee row.
/// Elevated HR/admin roles see the whole tenant; manager-only callers may
/// act on their own record or a direct report; plain employees only on
/// their own record. Callers must still enforce the permission gate.
async fn ensure_object_scope(db: &Db, user: &AuthUser, row: &Employee) -> ApiResult<()> {
    if is_elevated(&user.0.roles) {
        return Ok(());
    }
    let mine: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2")
            .bind(user.user_id())
            .bind(user.tenant_id())
            .fetch_optional(db)
            .await
            .map_err(map_db_error)?;
    let allowed = match mine {
        Some(m) => row.id == m || (is_manager_only(&user.0.roles) && row.manager_id == Some(m)),
        None => false,
    };
    if !allowed {
        return Err(ApiError::Forbidden);
    }
    Ok(())
}

pub(super) async fn get_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    Ok(Json(ApiResponse::new(fetch_scoped(&db, &user, id).await?)))
}

/// Employment record: the employee row carries the current employment terms
/// (joining date, type, designation, company/department/manager, status) in
/// this schema; effective-dated changes live in employment_history.
pub(super) async fn get_employment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    get_employee(user, Extension(db), Path(id)).await
}

pub(super) async fn list_history(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<HistoryRow>>>> {
    fetch_scoped(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, HistoryRow>(
        r#"SELECT id, change_type, snapshot, effective_from, created_at
           FROM emp.employment_history
           WHERE tenant_id = $1 AND employee_id = $2
           ORDER BY effective_from DESC, created_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Documents owned by this employee (org.documents, read-only projection;
/// the document service owns writes).
pub(super) async fn list_employee_documents(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<EmployeeDocumentRow>>>> {
    fetch_scoped(&db, &user, id).await?;
    let rows = sqlx::query_as::<_, EmployeeDocumentRow>(
        r#"SELECT id, name, category, mime_type, size_bytes, current_version,
                  owner_employee_id, created_at, updated_at
           FROM org.documents
           WHERE tenant_id = $1 AND owner_employee_id = $2
           ORDER BY updated_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn update_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateEmployeeRequest>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    require(&user, "employee.update")?;
    let first = match &body.first_name {
        Some(v) => Some(non_empty(v, "first_name")?),
        None => None,
    };
    let last = match &body.last_name {
        Some(v) => Some(non_empty(v, "last_name")?),
        None => None,
    };
    let designation = match &body.designation {
        Some(v) => Some(non_empty(v, "designation")?),
        None => None,
    };
    if first.is_none()
        && body.middle_name.is_none()
        && last.is_none()
        && body.date_of_birth.is_none()
        && body.employment_type.is_none()
        && designation.is_none()
    {
        return Err(ApiError::Validation("nothing to update".into()));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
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
    ensure_object_scope(&db, &user, &before).await?;
    if let Some(dob) = body.date_of_birth
        && dob >= before.joining_date
    {
        return Err(ApiError::Validation(
            "date_of_birth must precede joining_date".into(),
        ));
    }
    let after = sqlx::query_as::<_, Employee>(
        r#"UPDATE emp.employees
           SET first_name = COALESCE($3, first_name),
               middle_name = COALESCE($4, middle_name),
               last_name = COALESCE($5, last_name),
               date_of_birth = COALESCE($6, date_of_birth),
               employment_type = COALESCE($7, employment_type),
               designation = COALESCE($8, designation)
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, user_id, employee_number, first_name, middle_name,
                     last_name, date_of_birth, joining_date, employment_type, status,
                     designation, company_id, department_id, manager_id, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(first)
    .bind(body.middle_name.clone())
    .bind(last)
    .bind(body.date_of_birth)
    .bind(body.employment_type.clone())
    .bind(designation)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        r#"INSERT INTO emp.employment_history (tenant_id, employee_id, change_type, snapshot)
           VALUES ($1, $2, 'update', $3)"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(serde_json::json!({
        "before": serde_json::to_value(&before).map_err(|_| ApiError::Internal)?,
        "after": serde_json::to_value(&after).map_err(|_| ApiError::Internal)?,
        "actor_id": user.user_id(),
    }))
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "employee",
        id,
        "employee.updated",
        serde_json::json!({ "employee_id": id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(after)))
}

pub(super) async fn update_status(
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
    let after = set_status(SetStatusParams {
        user: &user,
        db: &db,
        id,
        status: body.status.as_str(),
        reason: body.reason.as_deref(),
        change_type: "status",
        event_type: "employee.status_changed",
        effective_from: None,
    })
    .await?;
    Ok(Json(ApiResponse::new(after)))
}

/// Separation: terminate the employment with an optional reason and effective
/// separation date, recorded in history (change_type='separation').
pub(super) async fn separate_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SeparationRequest>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    require(&user, "employee.status.manage")?;
    let after = set_status(SetStatusParams {
        user: &user,
        db: &db,
        id,
        status: "terminated",
        reason: body.reason.as_deref(),
        change_type: "separation",
        event_type: "employee.separated",
        effective_from: body.separation_date,
    })
    .await?;
    Ok(Json(ApiResponse::new(after)))
}

/// Status-transition parameters, grouped so `set_status` stays under the
/// argument-count lint without splitting the shared transactional logic.
struct SetStatusParams<'a> {
    user: &'a AuthUser,
    db: &'a Db,
    id: Uuid,
    status: &'a str,
    reason: Option<&'a str>,
    change_type: &'a str,
    event_type: &'a str,
    effective_from: Option<NaiveDate>,
}

async fn set_status(params: SetStatusParams<'_>) -> ApiResult<Employee> {
    let SetStatusParams {
        user,
        db,
        id,
        status,
        reason,
        change_type,
        event_type,
        effective_from,
    } = params;
    let mut tx = db.begin().await.map_err(map_db_error)?;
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
    ensure_object_scope(db, user, &before).await?;
    let after = sqlx::query_as::<_, Employee>(
        r#"UPDATE emp.employees SET status = $3 WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, user_id, employee_number, first_name, middle_name,
                     last_name, date_of_birth, joining_date, employment_type, status,
                     designation, company_id, department_id, manager_id, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(status)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let snapshot = serde_json::json!({
        "before_status": before.status,
        "after_status": after.status,
        "reason": reason,
        "actor_id": user.user_id(),
    });
    sqlx::query(
        r#"INSERT INTO emp.employment_history (tenant_id, employee_id, change_type, snapshot, effective_from)
           VALUES ($1, $2, $3, $4, COALESCE($5, current_date))"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(change_type)
    .bind(snapshot)
    .bind(effective_from)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "employee",
        id,
        event_type,
        serde_json::json!({ "status": after.status, "reason": reason }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(after)
}

/// Effective-dated change: the old employment record is preserved as history,
/// never overwritten in place.
pub(super) async fn transfer(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<TransferRequest>,
) -> ApiResult<Json<ApiResponse<Employee>>> {
    require(&user, "employee.update")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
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
    ensure_object_scope(&db, &user, &before).await?;
    // Validate every referenced record against this tenant (and the
    // effective company for departments), mirroring create_employee:
    // binds alone would happily link another tenant's rows in shared-DB mode.
    let effective_company = body.company_id.unwrap_or(before.company_id);
    if body.company_id.is_some() {
        let company_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM org.companies WHERE id = $1 AND tenant_id = $2)",
        )
        .bind(effective_company)
        .bind(user.tenant_id())
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !company_ok {
            return Err(ApiError::Validation(
                "company not found in your tenant".into(),
            ));
        }
    }
    if let Some(department_id) = body.department_id {
        let dept_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM org.departments WHERE id = $1 AND tenant_id = $2 AND company_id = $3)",
        )
        .bind(department_id)
        .bind(user.tenant_id())
        .bind(effective_company)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !dept_ok {
            return Err(ApiError::Validation(
                "department not found in this company".into(),
            ));
        }
    }
    if let Some(manager_id) = body.manager_id {
        if manager_id == id {
            return Err(ApiError::Validation(
                "employee cannot be their own manager".into(),
            ));
        }
        let manager_ok: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
        )
        .bind(manager_id)
        .bind(user.tenant_id())
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !manager_ok {
            return Err(ApiError::Validation(
                "manager not found in your tenant".into(),
            ));
        }
    }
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
    tx.commit().await.map_err(map_db_error)?;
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
pub(super) async fn delete_employee(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "employee.delete")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let before = sqlx::query_as::<_, Employee>(
        r#"SELECT id, tenant_id, user_id, employee_number, first_name, middle_name,
                  last_name, date_of_birth, joining_date, employment_type, status,
                  designation, company_id, department_id, manager_id, created_at
           FROM emp.employees WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    ensure_object_scope(&db, &user, &before).await?;

    sqlx::query("DELETE FROM emp.employment_history WHERE tenant_id = $1 AND employee_id = $2")
        .bind(user.tenant_id())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;

    let res = sqlx::query("DELETE FROM emp.employees WHERE id = $1 AND tenant_id = $2")
        .bind(id)
        .bind(user.tenant_id())
        .execute(&mut *tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db_err) if db_err.is_foreign_key_violation() => {
                ApiError::Conflict("cannot delete employee because related records exist (attendance/payroll/leave etc.). Deactivate/terminate instead.".into())
            }
            _ => map_db_error(e),
        })?;
    if res.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "employee",
        id,
        "employee.deleted",
        serde_json::json!({ "employee_id": id, "employee_number": before.employee_number }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
