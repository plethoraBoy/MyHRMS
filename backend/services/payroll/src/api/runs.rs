use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use uuid::Uuid;

use super::dto::{ListQuery, PayslipRow, RunCreate, RunRow};
use super::{Clients, to_api};
use crate::application::PayrollService;
use crate::infrastructure::{HttpEmployeeDirectory, PgPayrollRepository};

pub(super) async fn create_run(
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

pub(super) async fn list_runs(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<RunRow>>>> {
    require(&user, "payroll.view")?;
    let (_, per_page) = query.page.validated()?;
    let elevated = is_elevated(&user.0.roles);
    let mine = super::resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    if !elevated && mine.is_none() {
        return Ok(Json(ApiResponse::new(Vec::new())));
    }
    let rows = sqlx::query_as::<_, RunRow>(
        r#"SELECT r.id, p.year, p.month, r.status, r.totals_earnings, r.totals_deductions, r.totals_net,
                  r.processed_at, r.approved_at, r.finalized_at
           FROM payroll.runs r JOIN payroll.periods p ON p.id = r.period_id
           WHERE r.tenant_id = $1
             AND ($2::boolean = true OR EXISTS (
                 SELECT 1 FROM payroll.payslips ps
                 WHERE ps.tenant_id = r.tenant_id AND ps.run_id = r.id AND ps.employee_id = $3
             ))
           ORDER BY p.year DESC, p.month DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(elevated)
    .bind(mine)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_run(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "payroll.view")?;
    let elevated = is_elevated(&user.0.roles);
    let mine = super::resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    if !elevated && mine.is_none() {
        return Err(ApiError::NotFound);
    }
    let run = fetch_run(&db, user.tenant_id(), id)
        .await?
        .ok_or(ApiError::NotFound)?;
    let slips: Vec<PayslipRow> = sqlx::query_as::<_, PayslipRow>(
        r#"SELECT id, run_id, employee_id, period_year, period_month, gross, deductions, net, currency, generated_at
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
    if !elevated && slips.is_empty() {
        // Do not reveal run existence to non-elevated users with no payslip in it.
        return Err(ApiError::NotFound);
    }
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

pub(super) async fn process_run(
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
    ($name:ident, $method:ident, $permission:literal, $action:literal) => {
        pub(super) async fn $name(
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
            tracing::info!(
                tenant_id = %user.tenant_id(),
                run_id = %id,
                actor = %user.user_id(),
                action = $action,
                "payroll run transition"
            );
            Ok(StatusCode::NO_CONTENT)
        }
    };
}

transition_handler!(approve_run, approve_run, "payroll.approve", "approve");
transition_handler!(finalize_run, finalize_run, "payroll.approve", "finalize");
transition_handler!(reverse_run, reverse_run, "payroll.approve", "reverse");
pub(super) async fn reset_run(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    require(&user, "payroll.approve")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM payroll.runs WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let status = status.ok_or(ApiError::NotFound)?;
    // Safest default: only a processed (not yet approved) run may be reset.
    // Approved/finalized/reversed runs are financial records; resetting them
    // would silently delete payslip evidence. Draft has nothing to reset.
    if status != "processed" {
        return Err(ApiError::Conflict(format!(
            "cannot reset a {status} run (only a processed run can be reset to draft)"
        )));
    }
    sqlx::query("DELETE FROM payroll.items WHERE tenant_id=$1 AND run_id=$2")
        .bind(user.tenant_id())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    sqlx::query("DELETE FROM payroll.payslips WHERE tenant_id=$1 AND run_id=$2")
        .bind(user.tenant_id())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    sqlx::query(
        r#"UPDATE payroll.runs
           SET status='draft', totals_earnings=0, totals_deductions=0, totals_net=0,
               processed_by=NULL, processed_at=NULL, approved_by=NULL, approved_at=NULL, updated_at=now()
           WHERE id=$1 AND tenant_id=$2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    tracing::info!(
        tenant_id = %user.tenant_id(),
        run_id = %id,
        actor = %user.user_id(),
        "payroll run reset to draft"
    );
    Ok(StatusCode::NO_CONTENT)
}
