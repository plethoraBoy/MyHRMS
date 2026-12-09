use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, health, map_db_error};
use hrms_security::{AuthUser, JwtConfig, is_elevated, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::application::PayrollService;
use crate::domain::{CalcType, ComponentKind, PayrollError};
use crate::infrastructure::{HttpEmployeeDirectory, PgPayrollRepository};

#[derive(Clone)]
struct Clients {
    employee_url: String,
    internal_token: String,
}

#[derive(Debug, Deserialize)]
struct ComponentCreate {
    code: String,
    name: String,
    kind: String,
    calc_type: String,
    amount: Option<Decimal>,
    percent: Option<Decimal>,
    taxable: Option<bool>,
    effective_from: Option<NaiveDate>,
}

#[derive(Debug, Serialize, FromRow)]
struct ComponentRow {
    id: Uuid,
    code: String,
    name: String,
    kind: String,
    calc_type: String,
    amount: Option<Decimal>,
    percent: Option<Decimal>,
    taxable: bool,
    effective_from: NaiveDate,
    effective_to: Option<NaiveDate>,
    is_active: bool,
}

#[derive(Debug, Deserialize)]
struct SalaryCreate {
    employee_id: Uuid,
    basic_amount: Decimal,
    currency: Option<String>,
    effective_from: NaiveDate,
}

#[derive(Debug, Serialize, FromRow)]
struct SalaryRow {
    id: Uuid,
    employee_id: Uuid,
    basic_amount: Decimal,
    currency: String,
    effective_from: NaiveDate,
    effective_to: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
struct RunCreate {
    year: i32,
    month: i32,
}

#[derive(Debug, Serialize, FromRow)]
struct RunRow {
    id: Uuid,
    year: i32,
    month: i32,
    status: String,
    totals_earnings: Decimal,
    totals_deductions: Decimal,
    totals_net: Decimal,
    processed_at: Option<DateTime<Utc>>,
    approved_at: Option<DateTime<Utc>>,
    finalized_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
struct ListQuery {
    employee_id: Option<Uuid>,
    #[serde(flatten)]
    page: PageRequest,
}

#[derive(Debug, Serialize, FromRow)]
struct PayslipRow {
    id: Uuid,
    run_id: Uuid,
    employee_id: Uuid,
    period_year: i32,
    period_month: i32,
    gross: Decimal,
    deductions: Decimal,
    net: Decimal,
    currency: String,
    generated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct StatutoryUpsert {
    country_code: String,
    key: String,
    value: Decimal,
    effective_from: NaiveDate,
    effective_to: Option<NaiveDate>,
}

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let clients = Clients {
        employee_url: std::env::var("EMPLOYEE_URL")
            .unwrap_or_else(|_| "http://employee:8083".into()),
        internal_token,
    };
    Router::new()
        .route("/healthz", get(healthz))
        .route("/api/v1/payroll/openapi.json", get(openapi_docs))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/payroll/components",
            get(list_components).post(create_component),
        )
        .route(
            "/api/v1/payroll/salaries",
            get(list_salaries).post(create_salary),
        )
        .route("/api/v1/payroll/runs", get(list_runs).post(create_run))
        .route("/api/v1/payroll/runs/{id}", get(get_run))
        .route("/api/v1/payroll/runs/{id}/process", post(process_run))
        .route("/api/v1/payroll/runs/{id}/approve", post(approve_run))
        .route("/api/v1/payroll/runs/{id}/finalize", post(finalize_run))
        .route("/api/v1/payroll/runs/{id}/reverse", post(reverse_run))
        .route("/api/v1/payroll/payslips", get(list_payslips))
        .route("/api/v1/payroll/payslips/{id}", get(get_payslip))
        .route(
            "/api/v1/payroll/statutory-settings",
            get(list_statutory).post(upsert_statutory),
        )
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(Extension(db))
        .layer(Extension(jwt))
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
        "payroll",
        env!("CARGO_PKG_VERSION"),
        &[
            "/api/v1/payroll/components",
            "/api/v1/payroll/salaries",
            "/api/v1/payroll/runs",
            "/api/v1/payroll/runs/{id}",
            "/api/v1/payroll/runs/{id}/process",
            "/api/v1/payroll/runs/{id}/approve",
            "/api/v1/payroll/runs/{id}/finalize",
            "/api/v1/payroll/runs/{id}/reverse",
            "/api/v1/payroll/payslips",
            "/api/v1/payroll/payslips/{id}",
            "/api/v1/payroll/statutory-settings",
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

fn to_api(error: PayrollError) -> ApiError {
    match error {
        PayrollError::NotFound => ApiError::NotFound,
        PayrollError::InvalidTransition(from) => {
            ApiError::Conflict(format!("invalid payroll state transition from {from}"))
        }
        PayrollError::NoPayrollData => ApiError::Validation(
            "no payroll data: configure salary components and employee salaries first".into(),
        ),
        PayrollError::InvalidComponent => {
            ApiError::Validation("salary component configuration is invalid".into())
        }
        PayrollError::DirectoryUnavailable => ApiError::Internal,
        PayrollError::Database(error) => map_db_error(error),
    }
}

async fn resolve_employee_id(clients: &Clients, tenant: Uuid, user_id: Uuid) -> Option<Uuid> {
    #[derive(Deserialize)]
    struct EmployeeInfo {
        id: Uuid,
    }
    let url = format!(
        "{}/internal/employees/by-user/{}?tenant_id={}",
        clients.employee_url, user_id, tenant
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
    response
        .json::<ApiResponse<EmployeeInfo>>()
        .await
        .ok()
        .map(|p| p.data.id)
}

// ---------------------------------------------------------------- components

async fn create_component(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ComponentCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ComponentRow>>)> {
    require(&user, "payroll.manage")?;
    let code = non_empty(&body.code, "code")?.to_uppercase();
    let name = non_empty(&body.name, "name")?;
    let kind = ComponentKind::parse(&body.kind)
        .ok_or_else(|| ApiError::Validation("kind must be earning or deduction".into()))?;
    let calc_type = CalcType::parse(&body.calc_type).ok_or_else(|| {
        ApiError::Validation("calc_type must be fixed or percent_of_basic".into())
    })?;
    match calc_type {
        CalcType::Fixed if body.amount.is_none() => {
            return Err(ApiError::Validation(
                "amount is required for fixed components".into(),
            ));
        }
        CalcType::PercentOfBasic => match body.percent {
            Some(percent) if (Decimal::ZERO..=Decimal::ONE_HUNDRED).contains(&percent) => {}
            _ => return Err(ApiError::Validation("percent must be 0..=100".into())),
        },
        _ => {}
    }
    if body.amount.is_some_and(|amount| amount < Decimal::ZERO) {
        return Err(ApiError::Validation("amount cannot be negative".into()));
    }
    let row = sqlx::query_as::<_, ComponentRow>(
        r#"INSERT INTO payroll.salary_components
           (tenant_id, code, name, kind, calc_type, amount, percent, taxable, effective_from)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           RETURNING id, code, name, kind, calc_type, amount, percent, taxable, effective_from, effective_to, is_active"#,
    )
    .bind(user.tenant_id())
    .bind(code)
    .bind(name)
    .bind(kind.as_str())
    .bind(body.calc_type.to_lowercase())
    .bind(body.amount)
    .bind(body.percent)
    .bind(body.taxable.unwrap_or(true))
    .bind(body.effective_from.unwrap_or_else(|| Utc::now().date_naive()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_components(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ComponentRow>>>> {
    require(&user, "payroll.manage")?;
    let rows = sqlx::query_as::<_, ComponentRow>(
        r#"SELECT id, code, name, kind, calc_type, amount, percent, taxable, effective_from, effective_to, is_active
           FROM payroll.salary_components WHERE tenant_id = $1 ORDER BY code, effective_from DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// ------------------------------------------------------------------ salaries

async fn create_salary(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<SalaryCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SalaryRow>>)> {
    require(&user, "payroll.manage")?;
    if body.basic_amount <= Decimal::ZERO {
        return Err(ApiError::Validation("basic_amount must be positive".into()));
    }
    let currency = body.currency.unwrap_or_else(|| "INR".into()).to_uppercase();
    if currency.len() != 3 || !currency.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let row = sqlx::query_as::<_, SalaryRow>(
        r#"INSERT INTO payroll.employee_salaries
           (tenant_id, employee_id, basic_amount, currency, effective_from, created_by)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, employee_id, basic_amount, currency, effective_from, effective_to"#,
    )
    .bind(user.tenant_id())
    .bind(body.employee_id)
    .bind(body.basic_amount)
    .bind(currency)
    .bind(body.effective_from)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_salaries(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<SalaryRow>>>> {
    require(&user, "payroll.manage")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, SalaryRow>(
        r#"SELECT id, employee_id, basic_amount, currency, effective_from, effective_to
           FROM payroll.employee_salaries
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR employee_id = $2)
           ORDER BY effective_from DESC LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

// ---------------------------------------------------------------------- runs

async fn create_run(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<RunCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<RunRow>>)> {
    require(&user, "payroll.process")?;
    if !(1..=12).contains(&body.month) || !(2000..=2100).contains(&body.year) {
        return Err(ApiError::Validation("invalid payroll period".into()));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let period_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO payroll.periods (tenant_id, year, month)
           VALUES ($1,$2,$3)
           ON CONFLICT (tenant_id, year, month) DO UPDATE SET year = EXCLUDED.year
           RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(body.year)
    .bind(body.month)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let inserted: Option<Uuid> = sqlx::query_scalar(
        r#"INSERT INTO payroll.runs (tenant_id, period_id)
           VALUES ($1,$2)
           ON CONFLICT (tenant_id, period_id) WHERE status <> 'reversed' DO NOTHING
           RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(period_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some(run_id) = inserted else {
        return Err(ApiError::Conflict(
            "a payroll run already exists for this period".into(),
        ));
    };
    tx.commit().await.map_err(map_db_error)?;
    let row = fetch_run(&db, user.tenant_id(), run_id)
        .await?
        .ok_or(ApiError::Internal)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn fetch_run(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<Option<RunRow>> {
    sqlx::query_as::<_, RunRow>(
        r#"SELECT r.id, p.year, p.month, r.status, r.totals_earnings, r.totals_deductions, r.totals_net,
                  r.processed_at, r.approved_at, r.finalized_at
           FROM payroll.runs r JOIN payroll.periods p ON p.id = r.period_id
           WHERE r.id = $1 AND r.tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)
}

async fn list_runs(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<RunRow>>>> {
    require(&user, "payroll.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, RunRow>(
        r#"SELECT r.id, p.year, p.month, r.status, r.totals_earnings, r.totals_deductions, r.totals_net,
                  r.processed_at, r.approved_at, r.finalized_at
           FROM payroll.runs r JOIN payroll.periods p ON p.id = r.period_id
           WHERE r.tenant_id = $1
           ORDER BY p.year DESC, p.month DESC LIMIT $2 OFFSET $3"#,
    )
    .bind(user.tenant_id())
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn get_run(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "payroll.view")?;
    let run = fetch_run(&db, user.tenant_id(), id)
        .await?
        .ok_or(ApiError::NotFound)?;
    let slips: Vec<PayslipRow> = sqlx::query_as::<_, PayslipRow>(
        r#"SELECT id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency, generated_at
           FROM payroll.payslips WHERE tenant_id = $1 AND run_id = $2 ORDER BY employee_id"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "run": run, "payslips": slips }),
    )))
}

fn service(
    db: &Db,
    clients: &Clients,
) -> PayrollService<PgPayrollRepository, HttpEmployeeDirectory> {
    PayrollService::new(
        PgPayrollRepository::new(db.clone()),
        HttpEmployeeDirectory {
            base_url: clients.employee_url.clone(),
            internal_token: clients.internal_token.clone(),
        },
    )
}

async fn process_run(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "payroll.process")?;
    let outcome = service(&db, &clients)
        .process_run(user.tenant_id(), id, user.user_id())
        .await
        .map_err(to_api)?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "run_id": outcome.run_id,
        "employees": outcome.employees,
        "totals": {
            "earnings": outcome.totals.earnings.decimal(),
            "deductions": outcome.totals.deductions.decimal(),
            "net": outcome.totals.net.decimal(),
        }
    }))))
}

macro_rules! transition_handler {
    ($name:ident, $method:ident, $permission:literal) => {
        async fn $name(
            user: AuthUser,
            Extension(db): Extension<Db>,
            Extension(clients): Extension<Clients>,
            Path(id): Path<Uuid>,
        ) -> ApiResult<StatusCode> {
            require(&user, $permission)?;
            service(&db, &clients)
                .$method(user.tenant_id(), id, user.user_id())
                .await
                .map_err(to_api)?;
            Ok(StatusCode::NO_CONTENT)
        }
    };
}

transition_handler!(approve_run, approve_run, "payroll.approve");
transition_handler!(finalize_run, finalize_run, "payroll.approve");
transition_handler!(reverse_run, reverse_run, "payroll.approve");

// ----------------------------------------------------------------- payslips

async fn list_payslips(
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
        return Err(ApiError::Forbidden);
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

async fn get_payslip(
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

// ---------------------------------------------------------------- statutory

async fn list_statutory(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require(&user, "payroll.settings")?;
    let rows: Vec<(Uuid, String, String, Decimal, NaiveDate, Option<NaiveDate>)> = sqlx::query_as(
        r#"SELECT id, country_code, key, value, effective_from, effective_to
           FROM payroll.statutory_settings WHERE tenant_id = $1
           ORDER BY country_code, key, effective_from DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        rows.into_iter()
            .map(|(id, country, key, value, from, to)| {
                serde_json::json!({ "id": id, "country_code": country, "key": key, "value": value, "effective_from": from, "effective_to": to })
            })
            .collect(),
    )))
}

async fn upsert_statutory(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<StatutoryUpsert>,
) -> ApiResult<StatusCode> {
    require(&user, "payroll.settings")?;
    let country = body.country_code.trim().to_uppercase();
    if country.len() != 2 {
        return Err(ApiError::Validation(
            "country_code must be two letters".into(),
        ));
    }
    let key = non_empty(&body.key, "key")?;
    if let (Some(to), from) = (body.effective_to, body.effective_from)
        && to < from
    {
        return Err(ApiError::Validation(
            "effective_to must not precede effective_from".into(),
        ));
    }
    sqlx::query(
        r#"INSERT INTO payroll.statutory_settings
           (tenant_id, country_code, key, value, effective_from, effective_to)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (tenant_id, country_code, key, effective_from)
           DO UPDATE SET value = EXCLUDED.value, effective_to = EXCLUDED.effective_to"#,
    )
    .bind(user.tenant_id())
    .bind(country)
    .bind(key)
    .bind(body.value)
    .bind(body.effective_from)
    .bind(body.effective_to)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
