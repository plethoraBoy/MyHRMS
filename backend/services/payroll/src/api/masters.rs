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
fn parse_csv(input: &str) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut chars = input.chars().peekable();
    let mut in_quotes = false;
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else {
            match c {
                '"' if field.is_empty() => in_quotes = true,
                ',' => {
                    row.push(std::mem::take(&mut field));
                }
                '\r' => {}
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                _ => field.push(c),
            }
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows.into_iter()
        .filter(|r| r.iter().any(|f| !f.trim().is_empty()))
        .collect()
}

fn cell(row: &[String], col: &impl Fn(&str) -> Option<usize>, name: &str) -> String {
    col(name)
        .and_then(|i| row.get(i))
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct ImportCsvBody {
    pub csv: String,
}

pub(super) async fn import_salaries(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ImportCsvBody>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "payroll.manage")?;
    let rows = parse_csv(&body.csv);
    if rows.len() < 2 {
        return Err(ApiError::Validation(
            "csv must contain a header row and at least one data row".into(),
        ));
    }
    let header: Vec<String> = rows[0].iter().map(|h| h.trim().to_lowercase()).collect();
    let col = |name: &str| header.iter().position(|h| h == name);
    for required in ["employee_id", "basic_amount", "effective_from"] {
        if col(required).is_none() {
            return Err(ApiError::Validation(format!(
                "csv is missing required column {required}"
            )));
        }
    }
    let data_rows = &rows[1..];
    if data_rows.len() > 1000 {
        return Err(ApiError::Validation(
            "import is limited to 1000 rows".into(),
        ));
    }
    let mut created = 0usize;
    let mut errors: Vec<serde_json::Value> = Vec::new();
    for (index, row) in data_rows.iter().enumerate() {
        let row_number = index + 2;
        let employee_id = cell(row, &col, "employee_id");
        let basic_amount = cell(row, &col, "basic_amount");
        let currency = {
            let v = cell(row, &col, "currency");
            if v.is_empty() {
                "INR".to_string()
            } else {
                v.to_uppercase()
            }
        };
        let effective_from = cell(row, &col, "effective_from");
        let parsed = (|| -> ApiResult<(uuid::Uuid, Decimal, chrono::NaiveDate)> {
            let employee_id = uuid::Uuid::parse_str(employee_id.trim())
                .map_err(|_| ApiError::Validation("employee_id must be a UUID".into()))?;
            let basic_amount: Decimal = basic_amount.trim().parse().map_err(|_| {
                ApiError::Validation("basic_amount must be a decimal number".into())
            })?;
            if basic_amount <= Decimal::ZERO {
                return Err(ApiError::Validation(
                    "basic_amount must be greater than zero".into(),
                ));
            }
            let effective_from =
                chrono::NaiveDate::parse_from_str(effective_from.trim(), "%Y-%m-%d").map_err(
                    |_| ApiError::Validation("effective_from must be YYYY-MM-DD".into()),
                )?;
            Ok((employee_id, basic_amount, effective_from))
        })();
        match parsed {
            Err(e) => errors.push(serde_json::json!({ "row": row_number, "error": e.to_string() })),
            Ok((employee_id, basic_amount, effective_from)) => {
                let belongs: Option<uuid::Uuid> = sqlx::query_scalar(
                    "SELECT id FROM payroll.salary_structures WHERE tenant_id = $1 AND employee_id = $2 AND effective_from = $3",
                )
                .bind(user.tenant_id()).bind(employee_id).bind(effective_from)
                .fetch_optional(&db).await.map_err(map_db_error)?;
                if belongs.is_some() {
                    errors.push(serde_json::json!({ "row": row_number, "error": "salary for this employee and effective_from already exists" }));
                    continue;
                }
                // Ensure the employee belongs to this tenant (salary table has no FK to employees).
                let emp_ok: Option<uuid::Uuid> = sqlx::query_scalar(
                    "SELECT id FROM emp.employees WHERE id = $1 AND tenant_id = $2",
                )
                .bind(employee_id)
                .bind(user.tenant_id())
                .fetch_optional(&db)
                .await
                .map_err(map_db_error)?;
                if emp_ok.is_none() {
                    errors.push(serde_json::json!({ "row": row_number, "error": "employee not found in this tenant" }));
                    continue;
                }
                let res = sqlx::query(
                    r#"INSERT INTO payroll.salary_structures (tenant_id, employee_id, basic_amount, currency, effective_from)
                       VALUES ($1,$2,$3,$4,$5)"#,
                )
                .bind(user.tenant_id())
                .bind(employee_id)
                .bind(basic_amount)
                .bind(&currency)
                .bind(effective_from)
                .execute(&db)
                .await;
                match res {
                    Ok(_) => created += 1,
                    Err(e) => errors.push(serde_json::json!({ "row": row_number, "error": map_db_error(e).to_string() })),
                }
            }
        }
    }
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "created": created, "errors": errors, "total": data_rows.len() }),
    )))
}
fn require_tenant_admin(user: &AuthUser) -> ApiResult<()> {
    if user
        .0
        .roles
        .iter()
        .any(|r| r == "tenant_admin" || r == "super_admin")
    {
        Ok(())
    } else {
        Err(ApiError::Forbidden)
    }
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct ComponentUpdate {
    pub name: String,
    pub kind: String,
    pub calc_type: String,
    pub amount: Option<Decimal>,
    pub percent: Option<Decimal>,
    pub taxable: Option<bool>,
}

pub(super) async fn update_component(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    Json(body): Json<ComponentUpdate>,
) -> ApiResult<StatusCode> {
    require_tenant_admin(&user)?;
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
        CalcType::PercentOfBasic if body.percent.is_none() => {
            return Err(ApiError::Validation(
                "percent is required for percent_of_basic components".into(),
            ));
        }
        _ => {}
    }
    let res = sqlx::query(
        r#"UPDATE payroll.salary_components
           SET name=$1, kind=$2, calc_type=$3, amount=$4, percent=$5, taxable=COALESCE($6,taxable)
           WHERE id=$7 AND tenant_id=$8"#,
    )
    .bind(name)
    .bind(kind.as_str())
    .bind(calc_type.as_str())
    .bind(body.amount)
    .bind(body.percent)
    .bind(body.taxable)
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if res.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn delete_component(
    user: AuthUser,
    Extension(db): Extension<Db>,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> ApiResult<StatusCode> {
    require_tenant_admin(&user)?;
    let res = sqlx::query("DELETE FROM payroll.salary_components WHERE id=$1 AND tenant_id=$2")
        .bind(id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    if res.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn seed_default_components(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require_tenant_admin(&user)?;
    type DefaultComponent<'a> = (
        &'a str,
        &'a str,
        &'a str,
        &'a str,
        Option<Decimal>,
        Option<Decimal>,
        bool,
    );
    let defaults: Vec<DefaultComponent<'_>> = vec![
        (
            "HRA",
            "House Rent Allowance",
            "earning",
            "percent_of_basic",
            None,
            Some(Decimal::new(400, 1)),
            true,
        ),
        (
            "CONVEYANCE",
            "Conveyance Allowance",
            "earning",
            "fixed",
            Some(Decimal::new(160000, 2)),
            None,
            true,
        ),
        (
            "SPECIAL",
            "Special Allowance",
            "earning",
            "fixed",
            Some(Decimal::new(0, 2)),
            None,
            true,
        ),
        (
            "PF",
            "Provident Fund (Employee)",
            "deduction",
            "percent_of_basic",
            None,
            Some(Decimal::new(120, 1)),
            false,
        ),
        (
            "PT",
            "Professional Tax",
            "deduction",
            "fixed",
            Some(Decimal::new(20000, 2)),
            None,
            false,
        ),
    ];
    let mut created = 0i32;
    for (code, name, kind, calc, amount, percent, taxable) in defaults {
        let res = sqlx::query(
            r#"INSERT INTO payroll.salary_components (tenant_id, code, name, kind, calc_type, amount, percent, taxable, effective_from)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,current_date)
               ON CONFLICT (tenant_id, code, effective_from) DO NOTHING"#,
        )
        .bind(user.tenant_id()).bind(code).bind(name).bind(kind).bind(calc).bind(amount).bind(percent).bind(taxable)
        .execute(&db).await.map_err(map_db_error)?;
        if res.rows_affected() > 0 {
            created += 1;
        }
    }
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "created": created }),
    )))
}
