use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Datelike, NaiveDate, NaiveTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, InternalToken, JwtConfig, is_elevated, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::policy::{self, Policy};

#[derive(Debug, Serialize, FromRow)]
struct AttendanceRecord {
    id: Uuid,
    employee_id: Uuid,
    work_date: NaiveDate,
    check_in_at: Option<DateTime<Utc>>,
    check_out_at: Option<DateTime<Utc>>,
    status: String,
    source: String,
    worked_minutes: Option<i32>,
    notes: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
struct CorrectionRequest {
    id: Uuid,
    attendance_id: Uuid,
    employee_id: Uuid,
    requested_in: Option<DateTime<Utc>>,
    requested_out: Option<DateTime<Utc>>,
    reason: String,
    status: String,
    requested_by: Uuid,
    decided_by: Option<Uuid>,
    decided_at: Option<DateTime<Utc>>,
    decision_note: Option<String>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
struct PolicyResponse {
    shift_start: String,
    shift_end: String,
    grace_minutes: i32,
    half_day_minutes: i32,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    employee_id: Option<Uuid>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct SummaryQuery {
    employee_id: Option<Uuid>,
    /// YYYY-MM, defaults to the current month.
    month: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CorrectionListQuery {
    status: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Deserialize)]
struct CorrectionCreate {
    requested_in: Option<DateTime<Utc>>,
    requested_out: Option<DateTime<Utc>>,
    reason: String,
}

#[derive(Debug, Deserialize)]
struct DecisionBody {
    decision: String,
    note: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PolicyUpdate {
    shift_start: String,
    shift_end: String,
    grace_minutes: i32,
    half_day_minutes: i32,
}

#[derive(Debug, Deserialize)]
struct EmployeeInfo {
    id: Uuid,
    status: String,
}

#[derive(Debug, Deserialize)]
struct ManagerInfo {
    manager_user_id: Option<Uuid>,
}

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let employee_url =
        std::env::var("EMPLOYEE_URL").unwrap_or_else(|_| "http://employee:8083".into());
    router_with_employee_url(db, jwt, internal_token, employee_url)
}

/// Same router with the employee-service location injected, so tests can point
/// it at a contract stub instead of reading process env.
pub fn router_with_employee_url(
    db: Db,
    jwt: JwtConfig,
    internal_token: String,
    employee_url: String,
) -> Router {
    let clients = Clients {
        employee_url,
        internal_token: internal_token.clone(),
    };
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/attendance/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/attendance/today", get(today))
        .route("/api/v1/attendance/check-in", post(check_in))
        .route("/api/v1/attendance/check-out", post(check_out))
        .route("/api/v1/attendance/summary", get(summary))
        .route(
            "/api/v1/attendance/policy",
            get(get_policy).put(update_policy),
        )
        .route("/api/v1/attendance/corrections", get(list_corrections))
        .route(
            "/api/v1/attendance/corrections/{id}/decision",
            post(decide_correction),
        )
        .route(
            "/api/v1/attendance/{id}/corrections",
            post(create_correction_for),
        )
        .route("/api/v1/attendance", get(list_records))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
        .layer(Extension(InternalToken(internal_token)))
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
        "attendance",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/attendance/today",
            "/api/v1/attendance/check-in",
            "/api/v1/attendance/check-out",
            "/api/v1/attendance/summary",
            "/api/v1/attendance/policy",
            "/api/v1/attendance/corrections",
            "/api/v1/attendance/corrections/{id}/decision",
            "/api/v1/attendance/{id}/corrections",
            "/api/v1/attendance",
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

async fn resolve_employee(
    clients: &Clients,
    tenant_id: Uuid,
    user_id: Uuid,
) -> ApiResult<EmployeeInfo> {
    let url = format!(
        "{}/internal/employees/by-user/{}?tenant_id={}",
        clients.employee_url, user_id, tenant_id
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    if response.status() == StatusCode::NOT_FOUND {
        return Err(ApiError::Validation(
            "no employee record is linked to your account".into(),
        ));
    }
    if !response.status().is_success() {
        return Err(ApiError::Internal);
    }
    let payload: ApiResponse<EmployeeInfo> =
        response.json().await.map_err(|_| ApiError::Internal)?;
    Ok(payload.data)
}

async fn resolve_reports(clients: &Clients, tenant_id: Uuid, employee_id: Uuid) -> Vec<Uuid> {
    let url = format!(
        "{}/internal/employees/{}/reports?tenant_id={}",
        clients.employee_url, employee_id, tenant_id
    );
    let Ok(response) = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !response.status().is_success() {
        return Vec::new();
    }
    response
        .json::<ApiResponse<Vec<Uuid>>>()
        .await
        .map(|payload| payload.data)
        .unwrap_or_default()
}

async fn resolve_manager(clients: &Clients, tenant_id: Uuid, employee_id: Uuid) -> Option<Uuid> {
    let url = format!(
        "{}/internal/employees/{}/manager?tenant_id={}",
        clients.employee_url, employee_id, tenant_id
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let payload: ApiResponse<ManagerInfo> = response.json().await.ok()?;
    payload.data.manager_user_id
}

/// Employee ids the caller may read: whole tenant for HR/admin, otherwise self + direct reports.
async fn scope(clients: &Clients, user: &AuthUser) -> ApiResult<(bool, Vec<Uuid>)> {
    let tenant = user.tenant_id();
    if is_elevated(&user.0.roles) {
        return Ok((true, Vec::new()));
    }
    let mine = resolve_employee(clients, tenant, user.user_id()).await?.id;
    let mut ids = resolve_reports(clients, tenant, mine).await;
    ids.push(mine);
    Ok((false, ids))
}

async fn load_policy(db: &Db, tenant: Uuid) -> ApiResult<Policy> {
    let row: Option<(NaiveTime, NaiveTime, i32, i32)> = sqlx::query_as(
        "SELECT shift_start, shift_end, grace_minutes, half_day_minutes FROM att.policies WHERE tenant_id = $1",
    )
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?;
    Ok(match row {
        Some((shift_start, shift_end, grace_minutes, half_day_minutes)) => Policy {
            shift_start,
            shift_end,
            grace_minutes,
            half_day_minutes,
        },
        None => Policy::default(),
    })
}

async fn today(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<Option<AttendanceRecord>>>> {
    require(&user, "attendance.view")?;
    let employee = resolve_employee(&clients, user.tenant_id(), user.user_id()).await?;
    let record = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1 AND employee_id = $2 AND work_date = $3"#,
    )
    .bind(user.tenant_id())
    .bind(employee.id)
    .bind(Utc::now().date_naive())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(record)))
}

async fn check_in(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AttendanceRecord>>)> {
    require(&user, "attendance.view")?;
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    if employee.status != "active" && employee.status != "probation" {
        return Err(ApiError::Forbidden);
    }
    let record = sqlx::query_as::<_, AttendanceRecord>(
        r#"INSERT INTO att.attendance_records (tenant_id, employee_id, work_date, check_in_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (tenant_id, employee_id, work_date) DO NOTHING
           RETURNING id, employee_id, work_date, check_in_at, check_out_at, status, source,
                     worked_minutes, notes, created_at, updated_at"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(Utc::now().date_naive())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    match record {
        Some(record) => Ok((StatusCode::CREATED, Json(ApiResponse::new(record)))),
        None => Err(ApiError::Conflict(
            "you have already checked in today".into(),
        )),
    }
}

async fn check_out(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<AttendanceRecord>>> {
    require(&user, "attendance.view")?;
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    let policy = load_policy(&db, tenant).await?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let open = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1 AND employee_id = $2 AND work_date = $3 AND check_in_at IS NOT NULL
             AND check_out_at IS NULL
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(Utc::now().date_naive())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Conflict("no open check-in for today".into()))?;

    let now = Utc::now();
    let minutes = policy::worked_minutes(open.check_in_at.unwrap_or(now), now);
    let status = policy::day_status(&policy, minutes);
    let record = sqlx::query_as::<_, AttendanceRecord>(
        r#"UPDATE att.attendance_records
           SET check_out_at = $2, worked_minutes = $3, status = $4, updated_at = now()
           WHERE id = $1 AND tenant_id = $5
           RETURNING id, employee_id, work_date, check_in_at, check_out_at, status, source,
                     worked_minutes, notes, created_at, updated_at"#,
    )
    .bind(open.id)
    .bind(now)
    .bind(minutes as i32)
    .bind(status)
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "attendance",
        record.id,
        "attendance.checked_out",
        serde_json::json!({ "employee_id": record.employee_id, "worked_minutes": minutes }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(record)))
}

async fn list_records(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<AttendanceRecord>>>> {
    require(&user, "attendance.view")?;
    let (_, per_page) = query.page.validated()?;
    let (all, ids) = scope(&clients, &user).await?;
    if let Some(requested) = query.employee_id
        && !all
        && !ids.contains(&requested)
    {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND ($5::date IS NULL OR work_date >= $5)
             AND ($6::date IS NULL OR work_date <= $6)
           ORDER BY work_date DESC, created_at DESC
           LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.employee_id)
    .bind(query.from)
    .bind(query.to)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn summary(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<SummaryQuery>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "attendance.view")?;
    let (all, ids) = scope(&clients, &user).await?;
    if let Some(requested) = query.employee_id
        && !all
        && !ids.contains(&requested)
    {
        return Err(ApiError::Forbidden);
    }
    let month = query
        .month
        .unwrap_or_else(|| Utc::now().format("%Y-%m").to_string());
    let start = NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d")
        .map_err(|_| ApiError::Validation("month must be YYYY-MM".into()))?;
    let end = if start.month() == 12 {
        NaiveDate::from_ymd_opt(start.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(start.year(), start.month() + 1, 1)
    }
    .ok_or(ApiError::Internal)?
    .pred_opt()
    .ok_or(ApiError::Internal)?;

    let rows = sqlx::query_as::<_, AttendanceRecord>(
        r#"SELECT id, employee_id, work_date, check_in_at, check_out_at, status, source,
                  worked_minutes, notes, created_at, updated_at
           FROM att.attendance_records
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND work_date BETWEEN $5 AND $6
           ORDER BY work_date"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.employee_id)
    .bind(start)
    .bind(end)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    let total_minutes: i64 = rows
        .iter()
        .filter_map(|r| r.worked_minutes)
        .map(|m| m as i64)
        .sum();
    let count = |status: &str| rows.iter().filter(|r| r.status == status).count();
    Ok(Json(ApiResponse::new(serde_json::json!({
        "month": month,
        "records": rows,
        "totals": {
            "worked_minutes": total_minutes,
            "present_days": count("present"),
            "half_days": count("half_day"),
            "absent_days": count("absent"),
        }
    }))))
}

async fn get_policy(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<PolicyResponse>>> {
    require(&user, "attendance.view")?;
    let policy = load_policy(&db, user.tenant_id()).await?;
    Ok(Json(ApiResponse::new(PolicyResponse {
        shift_start: policy.shift_start.format("%H:%M").to_string(),
        shift_end: policy.shift_end.format("%H:%M").to_string(),
        grace_minutes: policy.grace_minutes,
        half_day_minutes: policy.half_day_minutes,
    })))
}

async fn update_policy(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<PolicyUpdate>,
) -> ApiResult<Json<ApiResponse<PolicyResponse>>> {
    require(&user, "attendance.manage")?;
    let parse = |value: &str, field: &str| {
        NaiveTime::parse_from_str(value, "%H:%M")
            .map_err(|_| ApiError::Validation(format!("{field} must be HH:MM")))
    };
    let shift_start = parse(&body.shift_start, "shift_start")?;
    let shift_end = parse(&body.shift_end, "shift_end")?;
    if body.grace_minutes < 0 || body.grace_minutes > 120 {
        return Err(ApiError::Validation("grace_minutes must be 0..=120".into()));
    }
    if body.half_day_minutes < 60 || body.half_day_minutes > 720 {
        return Err(ApiError::Validation(
            "half_day_minutes must be 60..=720".into(),
        ));
    }
    sqlx::query(
        r#"INSERT INTO att.policies (tenant_id, shift_start, shift_end, grace_minutes, half_day_minutes)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tenant_id) DO UPDATE
           SET shift_start = EXCLUDED.shift_start, shift_end = EXCLUDED.shift_end,
               grace_minutes = EXCLUDED.grace_minutes, half_day_minutes = EXCLUDED.half_day_minutes,
               updated_at = now()"#,
    )
    .bind(user.tenant_id())
    .bind(shift_start)
    .bind(shift_end)
    .bind(body.grace_minutes)
    .bind(body.half_day_minutes)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(PolicyResponse {
        shift_start: shift_start.format("%H:%M").to_string(),
        shift_end: shift_end.format("%H:%M").to_string(),
        grace_minutes: body.grace_minutes,
        half_day_minutes: body.half_day_minutes,
    })))
}

async fn create_correction_for(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(attendance_id): Path<Uuid>,
    Json(body): Json<CorrectionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CorrectionRequest>>)> {
    require(&user, "attendance.correct")?;
    let reason = non_empty(&body.reason, "reason")?;
    if body.requested_in.is_none() && body.requested_out.is_none() {
        return Err(ApiError::Validation(
            "request at least one corrected time".into(),
        ));
    }
    if !policy::validate_times(body.requested_in, body.requested_out) {
        return Err(ApiError::Validation(
            "requested_out must be after requested_in".into(),
        ));
    }
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    let record: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM att.attendance_records WHERE id = $1 AND tenant_id = $2 AND employee_id = $3",
    )
    .bind(attendance_id)
    .bind(tenant)
    .bind(employee.id)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    if record.is_none() {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, CorrectionRequest>(
        r#"INSERT INTO att.correction_requests
           (tenant_id, attendance_id, employee_id, requested_in, requested_out, reason, requested_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, attendance_id, employee_id, requested_in, requested_out, reason, status,
                     requested_by, decided_by, decided_at, decision_note, created_at"#,
    )
    .bind(tenant)
    .bind(attendance_id)
    .bind(employee.id)
    .bind(body.requested_in)
    .bind(body.requested_out)
    .bind(reason)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_corrections(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<CorrectionListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<CorrectionRequest>>>> {
    require(&user, "attendance.view")?;
    let (_, per_page) = query.page.validated()?;
    let (all, ids) = scope(&clients, &user).await?;
    let rows = sqlx::query_as::<_, CorrectionRequest>(
        r#"SELECT id, attendance_id, employee_id, requested_in, requested_out, reason, status,
                  requested_by, decided_by, decided_at, decision_note, created_at
           FROM att.correction_requests
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::text IS NULL OR status = $4)
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(all)
    .bind(&ids)
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn decide_correction(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<DecisionBody>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "attendance.approve")?;
    let decision = body.decision.to_lowercase();
    if decision != "approve" && decision != "reject" {
        return Err(ApiError::Validation(
            "decision must be approve or reject".into(),
        ));
    }
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let correction = sqlx::query_as::<_, CorrectionRequest>(
        r#"SELECT id, attendance_id, employee_id, requested_in, requested_out, reason, status,
                  requested_by, decided_by, decided_at, decision_note, created_at
           FROM att.correction_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if correction.status != "pending" {
        return Err(ApiError::Conflict("correction is no longer pending".into()));
    }
    if correction.requested_by == user.user_id() {
        return Err(ApiError::Forbidden);
    }
    let manager_user_id = resolve_manager(&clients, tenant, correction.employee_id).await;
    if !elevated && manager_user_id != Some(user.user_id()) {
        return Err(ApiError::Forbidden);
    }

    let new_status = if decision == "approve" {
        "approved"
    } else {
        "rejected"
    };
    if decision == "approve" {
        let policy = load_policy(&db, tenant).await?;
        let (in_at, out_at): (Option<DateTime<Utc>>, Option<DateTime<Utc>>) = sqlx::query_as(
            r#"SELECT COALESCE($2, check_in_at), COALESCE($3, check_out_at)
               FROM att.attendance_records WHERE id = $1 AND tenant_id = $4 FOR UPDATE"#,
        )
        .bind(correction.attendance_id)
        .bind(correction.requested_in)
        .bind(correction.requested_out)
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if !policy::validate_times(in_at, out_at) {
            return Err(ApiError::Validation(
                "corrected times would put checkout before check-in".into(),
            ));
        }
        let minutes = match (in_at, out_at) {
            (Some(start), Some(end)) => Some(policy::worked_minutes(start, end)),
            _ => None,
        };
        let status = minutes.map(|m| policy::day_status(&policy, m));
        sqlx::query(
            r#"UPDATE att.attendance_records
               SET check_in_at = $2, check_out_at = $3, worked_minutes = $4,
                   status = COALESCE($5, status), source = 'manual', updated_at = now()
               WHERE id = $1 AND tenant_id = $6"#,
        )
        .bind(correction.attendance_id)
        .bind(in_at)
        .bind(out_at)
        .bind(minutes.map(|m| m as i32))
        .bind(status)
        .bind(tenant)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }

    sqlx::query(
        r#"UPDATE att.correction_requests
           SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
           WHERE id = $1 AND tenant_id = $5"#,
    )
    .bind(id)
    .bind(new_status)
    .bind(user.user_id())
    .bind(body.note.as_deref())
    .bind(tenant)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "attendance_correction",
        id,
        "attendance.correction_decided",
        serde_json::json!({ "status": new_status, "recipient_id": correction.requested_by }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "id": id, "status": new_status }),
    )))
}
