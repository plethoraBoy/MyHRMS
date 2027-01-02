use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{ListQuery, PayslipRow};
use super::{Clients, resolve_employee_id};

pub(super) async fn list_payslips(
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
        // A login with no linked employee record simply has no payslips yet;
        // the self-service tab shows its empty state instead of an error.
        return Ok(Json(ApiResponse::new(Vec::new())));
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

pub(super) async fn get_payslip(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    let (slip, items) = load_payslip(&user, &db, &clients, id).await?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "payslip": slip, "items": items }),
    )))
}

/// Payslip as a downloadable PDF, with the same authorization and self-scoping
/// as `get_payslip`.
pub(super) async fn get_payslip_pdf(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Response> {
    let (slip, items) = load_payslip(&user, &db, &clients, id).await?;
    let company = company_name(&db, user.tenant_id()).await;
    let employee = employee_details(&db, user.tenant_id(), slip.employee_id).await;
    let pdf = super::payslip_pdf::render_payslip(
        super::payslip_pdf::PayslipPdfContext {
            company: company.as_deref(),
            employee_name: employee.as_ref().map(|e| e.0.as_str()),
            employee_number: employee.as_ref().and_then(|e| e.1.as_deref()),
            designation: employee.as_ref().and_then(|e| e.2.as_deref()),
        },
        &slip,
        &items,
    );
    let filename = format!(
        "payslip-{:04}-{:02}.pdf",
        slip.period_year, slip.period_month
    );
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/pdf"),
    );
    headers.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"{filename}\""))
            .map_err(|_| ApiError::Internal)?,
    );
    Ok((headers, pdf).into_response())
}

/// Shared read path: tenant-scoped fetch, employee self-scoping and the
/// component items for one payslip.
async fn load_payslip(
    user: &AuthUser,
    db: &Db,
    clients: &Clients,
    id: Uuid,
) -> ApiResult<(PayslipRow, Vec<(String, String, String, Decimal)>)> {
    require(user, "payroll.view")?;
    let elevated = is_elevated(&user.0.roles);
    let mine = resolve_employee_id(clients, user.tenant_id(), user.user_id()).await;
    let slip = sqlx::query_as::<_, PayslipRow>(
        r#"SELECT id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency, generated_at
           FROM payroll.payslips WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(db)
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
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    Ok((slip, items))
}

/// Best-effort employee details for payslip header (name, number, designation).
async fn employee_details(
    db: &Db,
    tenant: Uuid,
    employee_id: Uuid,
) -> Option<(String, Option<String>, Option<String>)> {
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        r#"SELECT COALESCE(NULLIF(TRIM(CONCAT(first_name,' ',last_name)), ''), employee_number) AS name,
                  employee_number,
                  designation
           FROM emp.employees WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(employee_id)
    .bind(tenant)
    .fetch_optional(db)
    .await
    .ok()
    .flatten();
    row.map(|(name, number, designation)| (name, Some(number), designation))
}

/// Company (or tenant) display name for the payslip header. Best effort: the
/// document still renders when the organization tables are unavailable.
async fn company_name(db: &Db, tenant: Uuid) -> Option<String> {
    let company: Option<String> = sqlx::query_scalar(
        "SELECT name FROM org.companies WHERE tenant_id = $1 ORDER BY created_at LIMIT 1",
    )
    .bind(tenant)
    .fetch_optional(db)
    .await
    .ok()
    .flatten();
    if company.is_some() {
        return company;
    }
    sqlx::query_scalar("SELECT name FROM org.tenants WHERE id = $1")
        .bind(tenant)
        .fetch_optional(db)
        .await
        .ok()
        .flatten()
}

/// CSV register of one payroll run (one row per payslip, plus totals) for
/// accounting or bank hand-off, returned as JSON text like the employee
/// export. The employee directory lives in another service, so rows carry
/// employee ids, not names.
pub(super) async fn export_run_payslips(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<String>>> {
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
    let rows: Vec<(Uuid, Decimal, Decimal, Decimal, String)> = sqlx::query_as(
        r#"SELECT employee_id, gross, deductions, net, currency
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

    let mut csv =
        String::from("employee_id,period_year,period_month,gross,deductions,net,currency\n");
    let (mut gross_total, mut deduction_total, mut net_total) =
        (Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
    for (employee_id, gross, deductions, net, currency) in &rows {
        gross_total += *gross;
        deduction_total += *deductions;
        net_total += *net;
        csv.push_str(&format!(
            "{employee_id},{year},{month},{gross},{deductions},{net},{}\n",
            currency.trim()
        ));
    }
    csv.push_str(&format!(
        "TOTAL,,,{gross_total},{deduction_total},{net_total},\n"
    ));
    Ok(Json(ApiResponse::new(csv)))
}
pub(super) async fn delete_payslip(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "payroll.approve")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row: Option<(Uuid, String, Decimal, Decimal, Decimal)> = sqlx::query_as(
        r#"SELECT p.run_id, r.status, p.gross, p.deductions, p.net
           FROM payroll.payslips p JOIN payroll.runs r ON r.id = p.run_id AND r.tenant_id = p.tenant_id
           WHERE p.id = $1 AND p.tenant_id = $2 FOR UPDATE OF p, r"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let (run_id, status, gross, deductions, net) = row.ok_or(ApiError::NotFound)?;
    // Safest default: only draft runs may have payslips deleted. Processed/approved
    // runs are in-flight financial records; finalized/reversed are immutable.
    if status != "draft" {
        return Err(ApiError::Conflict(format!(
            "cannot delete a payslip from a {status} run (only draft runs allow payslip deletion)"
        )));
    }
    sqlx::query("DELETE FROM payroll.items WHERE tenant_id=$1 AND run_id=$2 AND employee_id = (SELECT employee_id FROM payroll.payslips WHERE id=$3 AND tenant_id=$1)")
        .bind(user.tenant_id()).bind(run_id).bind(id).execute(&mut *tx).await.map_err(map_db_error)?;
    sqlx::query("DELETE FROM payroll.payslips WHERE id=$1 AND tenant_id=$2")
        .bind(id)
        .bind(user.tenant_id())
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    sqlx::query(
        r#"UPDATE payroll.runs SET totals_earnings = GREATEST(totals_earnings - $1, 0),
                                   totals_deductions = GREATEST(totals_deductions - $2, 0),
                                   totals_net = GREATEST(totals_net - $3, 0),
                                   updated_at = now()
           WHERE id=$4 AND tenant_id=$5"#,
    )
    .bind(gross)
    .bind(deductions)
    .bind(net)
    .bind(run_id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    tracing::info!(
        tenant_id = %user.tenant_id(),
        run_id = %run_id,
        payslip_id = %id,
        actor = %user.user_id(),
        "payroll payslip deleted"
    );
    Ok(StatusCode::NO_CONTENT)
}
