use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use super::{Clients, resolve_employee_id};

#[derive(Debug, Serialize, FromRow)]
pub(super) struct BenefitPlanRow {
    pub id: Uuid,
    pub name: String,
    pub plan_type: String,
    pub currency: String,
    pub monthly_employer_cost: Decimal,
    pub monthly_employee_cost: Decimal,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct BenefitEnrollmentRow {
    pub id: Uuid,
    pub plan_id: Uuid,
    pub employee_id: Uuid,
    pub status: String,
    pub enrolled_on: NaiveDate,
    pub ended_on: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PlanCreate {
    pub name: String,
    pub plan_type: Option<String>,
    pub currency: Option<String>,
    pub monthly_employer_cost: Decimal,
    pub monthly_employee_cost: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
pub(super) struct EnrollmentCreate {
    pub plan_id: Uuid,
    pub employee_id: Uuid,
    pub enrolled_on: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct EnrollmentStatusBody {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct EnrollmentQuery {
    pub employee_id: Option<Uuid>,
    #[serde(flatten)]
    pub page: PageRequest,
}

pub(super) async fn create_plan(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<PlanCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<BenefitPlanRow>>)> {
    require(&user, "benefits.manage")?;
    if body.monthly_employer_cost < Decimal::ZERO
        || body.monthly_employee_cost.unwrap_or(Decimal::ZERO) < Decimal::ZERO
    {
        return Err(ApiError::Validation(
            "benefit costs cannot be negative".into(),
        ));
    }
    let row = sqlx::query_as::<_, BenefitPlanRow>(
        r#"INSERT INTO payroll.benefit_plans
           (tenant_id, name, plan_type, currency, monthly_employer_cost, monthly_employee_cost)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, name, plan_type, currency, monthly_employer_cost, monthly_employee_cost, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.plan_type.unwrap_or_else(|| "insurance".into()))
    .bind(body.currency.unwrap_or_else(|| "INR".into()))
    .bind(body.monthly_employer_cost)
    .bind(body.monthly_employee_cost.unwrap_or(Decimal::ZERO))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_plans(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<BenefitPlanRow>>>> {
    require(&user, "benefits.view")?;
    let rows = sqlx::query_as::<_, BenefitPlanRow>(
        r#"SELECT id, name, plan_type, currency, monthly_employer_cost, monthly_employee_cost, is_active, created_at
           FROM payroll.benefit_plans WHERE tenant_id = $1 AND is_active ORDER BY name"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_enrollment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<EnrollmentCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<BenefitEnrollmentRow>>)> {
    require(&user, "benefits.manage")?;
    let plan_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM payroll.benefit_plans WHERE id = $1 AND tenant_id = $2 AND is_active)",
    )
    .bind(body.plan_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !plan_ok {
        return Err(ApiError::Validation(
            "benefit plan not found or inactive".into(),
        ));
    }
    let employee_ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM emp.employees WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.employee_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !employee_ok {
        return Err(ApiError::Validation(
            "employee not found in your tenant".into(),
        ));
    }
    let row = sqlx::query_as::<_, BenefitEnrollmentRow>(
        r#"INSERT INTO payroll.benefit_enrollments (tenant_id, plan_id, employee_id, enrolled_on)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (tenant_id, plan_id, employee_id)
           DO UPDATE SET status = 'active', ended_on = NULL
           RETURNING id, plan_id, employee_id, status, enrolled_on, ended_on, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.plan_id)
    .bind(body.employee_id)
    .bind(body.enrolled_on.unwrap_or_else(|| Utc::now().date_naive()))
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_enrollments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<EnrollmentQuery>,
) -> ApiResult<Json<ApiResponse<Vec<BenefitEnrollmentRow>>>> {
    require(&user, "benefits.view")?;
    let (_, per_page) = query.page.validated()?;
    // HR sees the tenant; everyone else sees only their own enrollment.
    let own: Option<Uuid> = if is_elevated(&user.0.roles) || user.has("benefits.manage") {
        None
    } else {
        Some(
            resolve_employee_id(&clients, user.tenant_id(), user.user_id())
                .await
                .ok_or(ApiError::Forbidden)?,
        )
    };
    if let Some(wanted) = query.employee_id
        && own.is_some_and(|mine| mine != wanted)
    {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, BenefitEnrollmentRow>(
        r#"SELECT id, plan_id, employee_id, status, enrolled_on, ended_on, created_at
           FROM payroll.benefit_enrollments
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR employee_id = $2)
             AND ($3::uuid IS NULL OR employee_id = $3)
           ORDER BY created_at DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(own)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_enrollment_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<EnrollmentStatusBody>,
) -> ApiResult<Json<ApiResponse<BenefitEnrollmentRow>>> {
    require(&user, "benefits.manage")?;
    if !matches!(body.status.as_str(), "active" | "cancelled") {
        return Err(ApiError::Validation(
            "status must be active or cancelled".into(),
        ));
    }
    let end_date = if body.status == "cancelled" {
        Some(Utc::now().date_naive())
    } else {
        None
    };
    let updated = sqlx::query(
        "UPDATE payroll.benefit_enrollments SET status = $3, ended_on = $4 WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(&body.status)
    .bind(end_date)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, BenefitEnrollmentRow>(
        r#"SELECT id, plan_id, employee_id, status, enrolled_on, ended_on, created_at
           FROM payroll.benefit_enrollments WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
