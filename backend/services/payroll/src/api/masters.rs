use axum::Json;
use axum::extract::{Extension, Query};
use axum::http::StatusCode;
use chrono::Utc;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;

use super::dto::{
    ComponentCreate, ComponentRow, ListQuery, SalaryCreate, SalaryRow, StatutoryUpsert,
};
use crate::domain::{CalcType, ComponentKind};

pub(super) async fn create_component(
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

pub(super) async fn list_components(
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

pub(super) async fn create_salary(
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

pub(super) async fn list_salaries(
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

pub(super) async fn list_statutory(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require(&user, "payroll.settings")?;
    let rows: Vec<(
        uuid::Uuid,
        String,
        String,
        Decimal,
        chrono::NaiveDate,
        Option<chrono::NaiveDate>,
    )> = sqlx::query_as(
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

pub(super) async fn upsert_statutory(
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
