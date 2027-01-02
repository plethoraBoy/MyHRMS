//! Payroll journal export for one run.
//!
//! GET /api/v1/payroll/runs/{id}/journal.csv
//!
//! Loads the run's payslips and renders the double-entry journal from
//! [`crate::domain::journal`]. The mapping is pure; this module only
//! authorises, scopes the run to the tenant and loads the rows.

use axum::extract::{Extension, Path};
use axum::http::header;
use axum::response::IntoResponse;
use hrms_common::{ApiError, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::{Clients, resolve_employee_id};
use crate::domain::journal::{self, JournalError, PayslipTotals};

fn to_api(error: JournalError) -> ApiError {
    match error {
        JournalError::Unbalanced => ApiError::Conflict(
            "payroll payslips are inconsistent (gross - deductions != net); refusing to export an unbalanced journal".into(),
        ),
        JournalError::MixedCurrency => ApiError::Conflict(
            "payroll run mixes currencies; a journal entry must be single-currency".into(),
        ),
        JournalError::InvalidPeriod => ApiError::Internal,
    }
}

/// Journal-style CSV of one payroll run (salary expense, statutory payables,
/// net pay payable) for accounting hand-off.
pub(super) async fn export_run_journal(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<impl IntoResponse> {
    require(&user, "payroll.view")?;
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    if !elevated && mine.is_none() {
        return Err(ApiError::NotFound);
    }
    let period: Option<(i32, i32)> = sqlx::query_as(
        r#"SELECT p.year, p.month
           FROM payroll.runs r JOIN payroll.periods p ON p.id = r.period_id
           WHERE r.id = $1 AND r.tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (year, month) = period.ok_or(ApiError::NotFound)?;
    let rows: Vec<(Decimal, Decimal, Decimal, String)> = sqlx::query_as(
        r#"SELECT gross, deductions, net, currency
           FROM payroll.payslips
           WHERE tenant_id = $1 AND run_id = $2
             AND ($3::boolean = true OR employee_id = $4)
           ORDER BY employee_id"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(elevated)
    .bind(mine)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    if !elevated && rows.is_empty() {
        return Err(ApiError::NotFound);
    }
    let payslips: Vec<PayslipTotals> = rows
        .into_iter()
        .map(|(gross, deductions, net, currency)| PayslipTotals {
            gross,
            deductions,
            net,
            currency,
        })
        .collect();
    let lines = journal::run_journal(year, month as u32, &payslips).map_err(to_api)?;
    let csv = journal::to_csv(&lines);
    Ok(([(header::CONTENT_TYPE, "text/csv; charset=utf-8")], csv))
}
