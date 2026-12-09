use axum::extract::{Extension, Path, Query};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, health, map_db_error};
use hrms_security::{AuthUser, InternalToken, JwtConfig, is_elevated, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::idempotency;
use crate::policy;

#[derive(Debug, Deserialize)]
struct ApplyRequest {
    leave_type_id: Uuid,
    start_date: NaiveDate,
    end_date: NaiveDate,
    reason: String,
}

#[derive(Debug, Deserialize)]
struct DecisionRequest {
    decision: String,
    comment: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BalanceQuery {
    year: Option<i32>,
    employee_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
struct ApplicationQuery {
    status: Option<String>,
    #[serde(flatten)]
    page: PageRequest,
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

#[derive(Debug, Serialize, FromRow)]
struct LeaveType {
    id: Uuid,
    code: String,
    name: String,
    accrual_per_year: Decimal,
    requires_approval: bool,
}

#[derive(Debug, Serialize, FromRow)]
struct LeaveBalance {
    id: Uuid,
    employee_id: Uuid,
    leave_type_id: Uuid,
    year: i32,
    balance_days: Decimal,
}

#[derive(Debug, Serialize, FromRow)]
struct LeaveApplication {
    id: Uuid,
    tenant_id: Uuid,
    employee_id: Uuid,
    leave_type_id: Uuid,
    start_date: NaiveDate,
    end_date: NaiveDate,
    days: Decimal,
    reason: String,
    status: String,
    requested_by: Uuid,
    decided_by: Option<Uuid>,
    decided_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
}

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let clients = Clients {
        employee_url: std::env::var("EMPLOYEE_URL")
            .unwrap_or_else(|_| "http://employee:8083".into()),
        internal_token: internal_token.clone(),
    };
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/leave/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route("/api/v1/leave/types", get(list_types))
        .route("/api/v1/leave/balances", get(list_balances))
        .route(
            "/api/v1/leave/applications",
            post(apply).get(list_applications),
        )
        .route("/api/v1/leave/applications/{id}/decision", post(decide))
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
        "leave",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/leave/types",
            "/api/v1/leave/balances",
            "/api/v1/leave/applications",
            "/api/v1/leave/applications/{id}/decision",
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

async fn list_types(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveType>>>> {
    require(&user, "employee.view")?;
    let rows = sqlx::query_as::<_, LeaveType>(
        r#"SELECT id, code, name, accrual_per_year, requires_approval FROM leave.leave_types
           WHERE tenant_id IS NULL OR tenant_id = $1 ORDER BY code"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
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

async fn resolve_employee_id(clients: &Clients, tenant_id: Uuid, user_id: Uuid) -> Option<Uuid> {
    resolve_employee(clients, tenant_id, user_id)
        .await
        .ok()
        .map(|employee| employee.id)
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

async fn apply(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    headers: HeaderMap,
    Json(body): Json<ApplyRequest>,
) -> ApiResult<(StatusCode, Json<ApiResponse<serde_json::Value>>)> {
    require(&user, "leave.apply")?;
    let key = idempotency::key_from_headers(&headers)?;
    let reason = non_empty(&body.reason, "reason")?;
    let tenant = user.tenant_id();
    let employee = resolve_employee(&clients, tenant, user.user_id()).await?;
    if employee.status != "active" && employee.status != "probation" {
        return Err(ApiError::Forbidden);
    }
    let days = policy::working_days(body.start_date, body.end_date)?;
    let year = policy::balance_year(body.start_date);
    // Resolve cross-service data before opening the transaction: never hold
    // database locks while waiting on another service.
    let approver_user_id = resolve_manager(&clients, tenant, employee.id).await;

    let accrual: Option<Decimal> = sqlx::query_scalar(
        r#"SELECT accrual_per_year FROM leave.leave_types
           WHERE id = $1 AND (tenant_id IS NULL OR tenant_id = $2)"#,
    )
    .bind(body.leave_type_id)
    .bind(tenant)
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let accrual = accrual.ok_or(ApiError::NotFound)?;

    let mut tx = db.begin().await.map_err(db_error)?;
    if let Some(cached) = idempotency::get(&mut *tx, tenant, "leave.apply", &key).await? {
        return Ok((StatusCode::CREATED, Json(ApiResponse::new(cached))));
    }

    // Assumption documented in docs/SCOPE.md: first application opens a balance
    // with the full annual accrual. HR adjustments are a later module.
    sqlx::query(
        r#"INSERT INTO leave.leave_balances
           (tenant_id, employee_id, leave_type_id, year, balance_days)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(year)
    .bind(accrual)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let conflicts: bool = sqlx::query_scalar(
        r#"SELECT EXISTS (
             SELECT 1 FROM leave.leave_requests
             WHERE tenant_id = $1 AND employee_id = $2
               AND status IN ('pending','approved')
               AND start_date <= $4 AND end_date >= $3
           )"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.start_date)
    .bind(body.end_date)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if conflicts {
        return Err(ApiError::Conflict(
            "leave range overlaps an existing request".into(),
        ));
    }

    let balance: Decimal = sqlx::query_scalar(
        r#"SELECT balance_days FROM leave.leave_balances
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4
           FOR UPDATE"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(year)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let pending: Decimal = sqlx::query_scalar(
        r#"SELECT COALESCE(sum(days), 0) FROM leave.leave_requests
           WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3
             AND EXTRACT(YEAR FROM start_date) = $4 AND status = 'pending'"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(year)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if balance - pending < days {
        return Err(ApiError::Conflict("insufficient leave balance".into()));
    }

    let request = sqlx::query_as::<_, LeaveApplication>(
        r#"INSERT INTO leave.leave_requests
           (tenant_id, employee_id, leave_type_id, start_date, end_date, days, reason, requested_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                     reason, status, requested_by, decided_by, decided_at, created_at"#,
    )
    .bind(tenant)
    .bind(employee.id)
    .bind(body.leave_type_id)
    .bind(body.start_date)
    .bind(body.end_date)
    .bind(days)
    .bind(reason)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"INSERT INTO leave.approval_actions
           (tenant_id, request_id, actor_id, action, previous_status, new_status)
           VALUES ($1,$2,$3,'submit','none','pending')"#,
    )
    .bind(tenant)
    .bind(request.id)
    .bind(user.user_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "leave_request",
        request.id,
        "leave.requested",
        serde_json::json!({
            "request_id": request.id,
            "employee_id": employee.id,
            "days": days,
            // Recipient is resolved by the owning service, not guessed by consumers.
            "approver_user_id": approver_user_id,
        }),
    )
    .await
    .map_err(map_db_error)?;

    let response = serde_json::json!({
        "id": request.id,
        "status": request.status,
        "days": request.days,
        "start_date": request.start_date,
        "end_date": request.end_date,
    });
    idempotency::put(&mut *tx, tenant, "leave.apply", &key, &response).await?;
    tx.commit().await.map_err(db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(response))))
}

async fn decide(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(body): Json<DecisionRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.approve")?;
    let key = idempotency::key_from_headers(&headers)?;
    let tenant = user.tenant_id();
    let decision = body.decision.to_lowercase();
    if decision != "approve" && decision != "reject" {
        return Err(ApiError::Validation(
            "decision must be approve or reject".into(),
        ));
    }
    let elevated = is_elevated(&user.0.roles);
    let mut tx = db.begin().await.map_err(db_error)?;
    if let Some(cached) = idempotency::get(&mut *tx, tenant, "leave.decision", &key).await? {
        return Ok(Json(ApiResponse::new(cached)));
    }
    let request = sqlx::query_as::<_, LeaveApplication>(
        r#"SELECT id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                  reason, status, requested_by, decided_by, decided_at, created_at
           FROM leave.leave_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if request.status != "pending" {
        return Err(ApiError::Conflict(
            "leave request is no longer pending".into(),
        ));
    }
    if request.requested_by == user.user_id() {
        return Err(ApiError::Forbidden);
    }

    let manager_user_id = resolve_manager(&clients, tenant, request.employee_id).await;
    if !policy::can_approve(user.user_id(), manager_user_id, elevated) {
        return Err(ApiError::Forbidden);
    }

    let new_status = if decision == "approve" {
        "approved"
    } else {
        "rejected"
    };
    if decision == "approve" {
        let year = policy::balance_year(request.start_date);
        let balance: Decimal = sqlx::query_scalar(
            r#"SELECT balance_days FROM leave.leave_balances
               WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $4
               FOR UPDATE"#,
        )
        .bind(tenant)
        .bind(request.employee_id)
        .bind(request.leave_type_id)
        .bind(year)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;
        if balance < request.days {
            return Err(ApiError::Conflict(
                "insufficient leave balance at approval time".into(),
            ));
        }
        sqlx::query(
            r#"UPDATE leave.leave_balances SET balance_days = balance_days - $4
               WHERE tenant_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND year = $5"#,
        )
        .bind(tenant)
        .bind(request.employee_id)
        .bind(request.leave_type_id)
        .bind(request.days)
        .bind(year)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }

    let decided = sqlx::query_as::<_, LeaveApplication>(
        r#"UPDATE leave.leave_requests
           SET status = $3, decided_by = $4, decided_at = now(), decision_note = $5
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                     reason, status, requested_by, decided_by, decided_at, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(new_status)
    .bind(user.user_id())
    .bind(body.comment.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    sqlx::query(
        r#"INSERT INTO leave.approval_actions
           (tenant_id, request_id, actor_id, action, previous_status, new_status, comment)
           VALUES ($1,$2,$3,$4,'pending',$5,$6)"#,
    )
    .bind(tenant)
    .bind(id)
    .bind(user.user_id())
    .bind(&decision)
    .bind(new_status)
    .bind(body.comment.as_deref())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    enqueue_event(
        &mut *tx,
        tenant,
        "leave_request",
        id,
        "leave.decided",
        serde_json::json!({
            "request_id": id,
            "status": new_status,
            "actor_id": user.user_id(),
            "recipient_id": request.requested_by,
        }),
    )
    .await
    .map_err(map_db_error)?;

    let response = serde_json::json!({
        "id": decided.id, "status": decided.status, "decided_by": decided.decided_by,
        "decided_at": decided.decided_at,
    });
    idempotency::put(&mut *tx, tenant, "leave.decision", &key, &response).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(ApiResponse::new(response)))
}

async fn list_applications(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ApplicationQuery>,
) -> ApiResult<Json<ApiResponse<Vec<LeaveApplication>>>> {
    require(&user, "leave.view")?;
    let (_, per_page) = query.page.validated()?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    let mut scope_ids: Vec<Uuid> = Vec::new();
    if !elevated {
        let mine = resolve_employee_id(&clients, tenant, user.user_id())
            .await
            .ok_or(ApiError::Forbidden)?;
        scope_ids = resolve_reports(&clients, tenant, mine).await;
        scope_ids.push(mine);
    }
    let rows = sqlx::query_as::<_, LeaveApplication>(
        r#"SELECT id, tenant_id, employee_id, leave_type_id, start_date, end_date, days,
                  reason, status, requested_by, decided_by, decided_at, created_at
           FROM leave.leave_requests
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::boolean = false OR employee_id = ANY($4))
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(tenant)
    .bind(query.status)
    .bind(!elevated)
    .bind(&scope_ids)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn list_balances(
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

fn db_error(e: sqlx::Error) -> ApiError {
    map_db_error(e)
}
