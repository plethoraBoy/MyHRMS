use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;
use serde::Deserialize;
use uuid::Uuid;

use super::Clients;
use crate::expiry::run_year_end_expiry;

#[derive(Debug, Deserialize)]
pub(super) struct AccrualRunRequest {
    pub year: i32,
    pub month: i32,
}

/// Manual year-end expiry: `year` is the year that is starting, so the
/// previous year's balances are expired (see `crate::expiry`).
#[derive(Debug, Deserialize)]
pub(super) struct ExpiryRunRequest {
    pub year: i32,
}

pub(super) async fn run_accrual(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<AccrualRunRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.accrual.run")?;
    let tenant = user.tenant_id();
    let outcome = run_monthly_accrual(
        &db,
        &clients,
        tenant,
        body.year,
        body.month,
        Some(user.user_id()),
    )
    .await?;
    // Year-end expiry follows every successful accrual run for year Y: the
    // first run of the year expires Y-1, so a late or missed January is still
    // closed by the next run. The expiry ledger makes this a no-op afterwards.
    let expiry = if body.year > 2000 {
        Some(run_year_end_expiry(&db, tenant, body.year, Some(user.user_id())).await?)
    } else {
        None
    };
    Ok(Json(ApiResponse::new(serde_json::json!({
        "period_year": body.year,
        "period_month": body.month,
        "already_ran": outcome.already_ran,
        "employees_credited": outcome.employees_credited,
        "days_credited": outcome.days_credited,
        "expiry": expiry.map(|expiry| serde_json::json!({
            "expired_year": expiry.expired_year,
            "already_ran": expiry.already_ran,
            "balances_expired": expiry.balances_expired,
            "days_expired": expiry.days_expired,
        })),
    }))))
}

pub(super) async fn run_expiry(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ExpiryRunRequest>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "leave.accrual.run")?;
    let outcome =
        run_year_end_expiry(&db, user.tenant_id(), body.year, Some(user.user_id())).await?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "year": body.year,
        "expired_year": outcome.expired_year,
        "already_ran": outcome.already_ran,
        "balances_expired": outcome.balances_expired,
        "days_expired": outcome.days_expired,
    }))))
}

/// One `leave.accrual_runs` row as selected by `list_runs`.
type AccrualRunRow = (
    i32,
    i32,
    i32,
    Decimal,
    chrono::DateTime<chrono::Utc>,
    Option<Uuid>,
);

pub(super) async fn list_runs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require(&user, "leave.accrual.run")?;
    let rows: Vec<AccrualRunRow> = sqlx::query_as(
        r#"SELECT period_year, period_month, employees_credited, days_credited, created_at, run_by
               FROM leave.accrual_runs
               WHERE tenant_id = $1
               ORDER BY period_year DESC, period_month DESC
               LIMIT 36"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        rows.into_iter()
            .map(|(year, month, employees, days, created_at, run_by)| {
                serde_json::json!({
                    "period_year": year,
                    "period_month": month,
                    "employees_credited": employees,
                    "days_credited": days,
                    "created_at": created_at,
                    "run_by": run_by,
                })
            })
            .collect(),
    )))
}

pub(crate) struct AccrualOutcome {
    pub already_ran: bool,
    pub employees_credited: i64,
    pub days_credited: Decimal,
}

/// Credits one month of accrual for every active employee.
///
/// Idempotent per (tenant, period): the ledger row in `leave.accrual_runs` is
/// claimed inside the same transaction as the balance updates, so a failed run
/// rolls back completely and a retried or concurrent run can never credit the
/// same month twice. The per-type cap (`max_days`) is applied in the upsert,
/// and only rows that actually received days are counted.
pub(crate) async fn run_monthly_accrual(
    db: &Db,
    clients: &Clients,
    tenant: Uuid,
    year: i32,
    month: i32,
    run_by: Option<Uuid>,
) -> ApiResult<AccrualOutcome> {
    if !(2000..=2100).contains(&year) || !(1..=12).contains(&month) {
        return Err(ApiError::Validation(
            "period must be a real year and month".into(),
        ));
    }
    let nothing = |already_ran: bool| AccrualOutcome {
        already_ran,
        employees_credited: 0,
        days_credited: Decimal::ZERO,
    };

    // Nothing configured for this tenant: do not even claim a ledger row.
    let configured: bool = sqlx::query_scalar(
        r#"SELECT EXISTS (
             SELECT 1 FROM leave.leave_types
             WHERE (tenant_id IS NULL OR tenant_id = $1)
               AND accrual_days_per_month IS NOT NULL AND accrual_days_per_month > 0
           )"#,
    )
    .bind(tenant)
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    if !configured {
        return Ok(nothing(true));
    }

    // Roster first: never hold a transaction open across an HTTP call.
    let roster = active_employee_ids(clients, tenant).await?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let run: Option<Uuid> = sqlx::query_scalar(
        r#"INSERT INTO leave.accrual_runs (tenant_id, period_year, period_month, run_by)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (tenant_id, period_year, period_month) DO NOTHING
           RETURNING id"#,
    )
    .bind(tenant)
    .bind(year)
    .bind(month)
    .bind(run_by)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some(run) = run else {
        tx.rollback().await.ok();
        return Ok(nothing(true));
    };

    let types: Vec<(Uuid, Decimal, Option<Decimal>)> = sqlx::query_as(
        r#"SELECT id, accrual_days_per_month, max_days FROM leave.leave_types
           WHERE (tenant_id IS NULL OR tenant_id = $1)
             AND accrual_days_per_month IS NOT NULL AND accrual_days_per_month > 0"#,
    )
    .bind(tenant)
    .fetch_all(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let mut employees_credited = 0i64;
    let mut days_credited = Decimal::ZERO;
    for (type_id, per_month, max_days) in types {
        if roster.is_empty() {
            break;
        }
        let before: Decimal = sqlx::query_scalar(
            r#"SELECT COALESCE(sum(balance_days), 0) FROM leave.leave_balances
               WHERE tenant_id = $1 AND leave_type_id = $2 AND year = $3"#,
        )
        .bind(tenant)
        .bind(type_id)
        .bind(year)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;

        let credited = sqlx::query(
            r#"INSERT INTO leave.leave_balances AS b
                 (tenant_id, employee_id, leave_type_id, year, balance_days)
               SELECT $1, e, $2, $3, LEAST($4, COALESCE($6, $4))
               FROM UNNEST($5::uuid[]) AS e
               ON CONFLICT (tenant_id, employee_id, leave_type_id, year) DO UPDATE
               SET balance_days = LEAST(b.balance_days + $4, COALESCE($6, b.balance_days + $4))
               WHERE $6::numeric IS NULL OR b.balance_days < $6"#,
        )
        .bind(tenant)
        .bind(type_id)
        .bind(year)
        .bind(per_month)
        .bind(&roster)
        .bind(max_days)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?
        .rows_affected();

        let after: Decimal = sqlx::query_scalar(
            r#"SELECT COALESCE(sum(balance_days), 0) FROM leave.leave_balances
               WHERE tenant_id = $1 AND leave_type_id = $2 AND year = $3"#,
        )
        .bind(tenant)
        .bind(type_id)
        .bind(year)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_db_error)?;

        employees_credited += credited as i64;
        days_credited += after - before;
    }

    sqlx::query(
        "UPDATE leave.accrual_runs SET employees_credited = $2, days_credited = $3 WHERE id = $1",
    )
    .bind(run)
    .bind(i32::try_from(employees_credited).unwrap_or(i32::MAX))
    .bind(days_credited)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(AccrualOutcome {
        already_ran: false,
        employees_credited,
        days_credited,
    })
}

/// Active and probation employees of the tenant, from the employee service's
/// internal roster endpoint (no direct cross-service table access).
async fn active_employee_ids(clients: &Clients, tenant: Uuid) -> ApiResult<Vec<Uuid>> {
    let url = format!(
        "{}/internal/employees?tenant_id={}",
        clients.employee_url, tenant
    );
    let response = reqwest::Client::new()
        .get(url)
        .header("x-internal-token", &clients.internal_token)
        .send()
        .await
        .map_err(|_| ApiError::Internal)?;
    if !response.status().is_success() {
        return Err(ApiError::Internal);
    }
    let payload: ApiResponse<Vec<serde_json::Value>> =
        response.json().await.map_err(|_| ApiError::Internal)?;
    Ok(payload
        .data
        .into_iter()
        .filter(|row| {
            matches!(
                row.get("status").and_then(|status| status.as_str()),
                Some("active" | "probation")
            )
        })
        .filter_map(|row| {
            row.get("id")
                .and_then(|id| id.as_str())
                .and_then(|id| Uuid::parse_str(id).ok())
        })
        .collect())
}

/// Background loop started by the people-workforce binary: once per interval,
/// credit the previous month's accrual for every active tenant database that
/// has accrual configured. Safe to run in every replica - the ledger row
/// serialises concurrent runs. No-op when no leave type accrues monthly.
pub async fn run_worker(db: Db) {
    use chrono::Datelike;

    let clients = Clients {
        employee_url: std::env::var("EMPLOYEE_URL")
            .unwrap_or_else(|_| "http://employee:8083".into()),
        internal_token: std::env::var("INTERNAL_SERVICE_TOKEN").unwrap_or_default(),
    };
    let pools = hrms_database::TenantPools::new(db.clone(), 3);
    let interval_secs: u64 = std::env::var("LEAVE_ACCRUAL_INTERVAL_SECS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(6 * 3600);
    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(interval_secs));
    loop {
        ticker.tick().await;
        let now = chrono::Utc::now().date_naive();
        let first_of_month =
            chrono::NaiveDate::from_ymd_opt(now.year(), now.month(), 1).unwrap_or(now);
        let (year, month) = match first_of_month.pred_opt() {
            Some(last_of_previous) => (last_of_previous.year(), last_of_previous.month()),
            None => (now.year(), now.month()),
        };
        let tenants: Vec<Uuid> = sqlx::query_scalar(
            "SELECT tenant_id FROM shared.tenant_databases WHERE status = 'active'",
        )
        .fetch_all(&db)
        .await
        .unwrap_or_default();
        for tenant in tenants {
            let Ok(pool) = pools.pool_for(tenant).await else {
                continue;
            };
            // Bind the tenant GUC for the whole per-tenant run: after migration 0092
            // the fail-closed RLS policy hides rows when the context is empty, so
            // background accrual/expiry must execute inside `with_tenant_context`.
            hrms_database::with_tenant_context(tenant, async {
                match run_monthly_accrual(&pool, &clients, tenant, year, month as i32, None).await {
                    Ok(outcome) => {
                        if !outcome.already_ran {
                            tracing::info!(
                                %tenant, year, month,
                                employees = outcome.employees_credited,
                                days = %outcome.days_credited,
                                "monthly leave accrual credited"
                            );
                        }
                        // Close the previous year on the first run of the year;
                        // the expiry ledger makes later runs no-ops.
                        if year > 2000 {
                            match run_year_end_expiry(&pool, tenant, year, None).await {
                                Ok(expiry) if !expiry.already_ran => tracing::info!(
                                    %tenant, expired_year = expiry.expired_year,
                                    balances = expiry.balances_expired,
                                    days = %expiry.days_expired,
                                    "year-end leave expiry applied"
                                ),
                                Ok(_) => {}
                                Err(error) => {
                                    tracing::warn!(%tenant, ?error, "year-end leave expiry failed; will retry")
                                }
                            }
                        }
                    }
                    Err(error) => {
                        tracing::warn!(%tenant, ?error, "monthly leave accrual failed; will retry")
                    }
                }
            })
            .await;
        }
    }
}
