use axum::Json;
use axum::extract::Extension;
use chrono::NaiveDate;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use serde::Deserialize;
use uuid::Uuid;

use super::Clients;
use super::dto::CreateEmployeeRequest;
use super::employees::create_employee;

const MAX_IMPORT_ROWS: usize = 1000;

type EmployeeExportRow = (
    String,
    String,
    Option<String>,
    String,
    Option<NaiveDate>,
    NaiveDate,
    String,
    String,
    Uuid,
    Option<Uuid>,
    Option<Uuid>,
    String,
);
const EXPORT_HEADER: &str = "employee_number,first_name,middle_name,last_name,date_of_birth,joining_date,employment_type,designation,company_id,department_id,manager_id,status";

#[derive(Debug, Deserialize)]
pub(super) struct ImportBody {
    pub csv: String,
}

/// Minimal RFC-4180-style parser: quoted fields, doubled quotes, embedded
/// commas/newlines inside quotes, CRLF or LF line endings.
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

fn csv_escape(value: &str) -> String {
    if value.contains(',') || value.contains('"') || value.contains('\n') {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

pub(super) async fn export_employees(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<String>>> {
    require(&user, "reports.export")?;
    // HR/admins export the tenant; managers export their reporting line only.
    let rows: Vec<EmployeeExportRow> = if is_elevated(&user.0.roles) {
        sqlx::query_as(
            r#"SELECT employee_number, first_name, middle_name, last_name, date_of_birth,
                          joining_date, employment_type, designation, company_id,
                          department_id, manager_id, status
                   FROM emp.employees WHERE tenant_id = $1 ORDER BY employee_number"#,
        )
        .bind(user.tenant_id())
        .fetch_all(&db)
        .await
        .map_err(map_db_error)?
    } else {
        let mine: Option<Uuid> = sqlx::query_scalar(
            "SELECT id FROM emp.employees WHERE user_id = $1 AND tenant_id = $2",
        )
        .bind(user.user_id())
        .bind(user.tenant_id())
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?;
        let root = mine.ok_or(ApiError::Forbidden)?;
        sqlx::query_as(
                r#"WITH RECURSIVE line AS (
                       SELECT id FROM emp.employees WHERE id = $2 AND tenant_id = $1
                       UNION ALL
                       SELECT e.id FROM emp.employees e JOIN line l ON e.manager_id = l.id
                       WHERE e.tenant_id = $1
                   )
                   SELECT e.employee_number, e.first_name, e.middle_name, e.last_name, e.date_of_birth,
                          e.joining_date, e.employment_type, e.designation, e.company_id,
                          e.department_id, e.manager_id, e.status
                   FROM emp.employees e JOIN line ON line.id = e.id
                   ORDER BY e.employee_number"#,
            )
            .bind(user.tenant_id())
            .bind(root)
            .fetch_all(&db)
            .await
            .map_err(map_db_error)?
    };
    let mut out = String::from(EXPORT_HEADER);
    out.push('\n');
    for r in rows {
        let fields = [
            r.0,
            r.1,
            r.2.unwrap_or_default(),
            r.3,
            r.4.map(|d| d.to_string()).unwrap_or_default(),
            r.5.to_string(),
            r.6,
            r.7,
            r.8.to_string(),
            r.9.map(|v| v.to_string()).unwrap_or_default(),
            r.10.map(|v| v.to_string()).unwrap_or_default(),
            r.11,
        ];
        out.push_str(
            &fields
                .iter()
                .map(|f| csv_escape(f))
                .collect::<Vec<_>>()
                .join(","),
        );
        out.push('\n');
    }
    Ok(Json(ApiResponse::new(out)))
}

fn cell<'a>(row: &'a [String], col: &dyn Fn(&str) -> Option<usize>, name: &str) -> Option<&'a str> {
    col(name).map(|i| row.get(i).map(|s| s.trim()).unwrap_or(""))
}

fn parse_uuid(value: &str, field: &str) -> ApiResult<Uuid> {
    Uuid::parse_str(value.trim())
        .map_err(|_| ApiError::Validation(format!("{field} must be a UUID")))
}

fn parse_date(value: &str, field: &str) -> ApiResult<NaiveDate> {
    NaiveDate::parse_from_str(value.trim(), "%Y-%m-%d")
        .map_err(|_| ApiError::Validation(format!("{field} must be YYYY-MM-DD")))
}

pub(super) async fn import_employees(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<ImportBody>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "employee.create")?;
    let rows = parse_csv(&body.csv);
    if rows.len() < 2 {
        return Err(ApiError::Validation(
            "csv must contain a header row and at least one data row".into(),
        ));
    }
    let header: Vec<String> = rows[0].iter().map(|h| h.trim().to_lowercase()).collect();
    let col = |name: &str| header.iter().position(|h| h == name);
    for required in [
        "employee_number",
        "first_name",
        "last_name",
        "joining_date",
        "designation",
        "company_id",
    ] {
        if col(required).is_none() {
            return Err(ApiError::Validation(format!(
                "csv is missing required column {required}"
            )));
        }
    }
    let data_rows = &rows[1..];
    if data_rows.len() > MAX_IMPORT_ROWS {
        return Err(ApiError::Validation(format!(
            "import is limited to {MAX_IMPORT_ROWS} rows"
        )));
    }

    let mut created = 0usize;
    let mut errors: Vec<serde_json::Value> = Vec::new();
    for (index, row) in data_rows.iter().enumerate() {
        let row_number = index + 2;
        let attempt = |row: &[String]| -> ApiResult<CreateEmployeeRequest> {
            let get = |name: &str| cell(row, &col, name).unwrap_or("").to_string();
            let opt_uuid = |name: &str| -> ApiResult<Option<Uuid>> {
                let value = get(name);
                if value.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(parse_uuid(&value, name)?))
                }
            };
            let opt_date = |name: &str| -> ApiResult<Option<NaiveDate>> {
                let value = get(name);
                if value.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(parse_date(&value, name)?))
                }
            };
            let roles_raw = get("account_roles");
            Ok(CreateEmployeeRequest {
                employee_number: get("employee_number"),
                first_name: get("first_name"),
                middle_name: {
                    let v = get("middle_name");
                    if v.is_empty() { None } else { Some(v) }
                },
                last_name: get("last_name"),
                date_of_birth: opt_date("date_of_birth")?,
                joining_date: parse_date(&get("joining_date"), "joining_date")?,
                employment_type: {
                    let v = get("employment_type");
                    if v.is_empty() { None } else { Some(v) }
                },
                designation: get("designation"),
                company_id: parse_uuid(&get("company_id"), "company_id")?,
                department_id: opt_uuid("department_id")?,
                manager_id: opt_uuid("manager_id")?,
                account_email: {
                    let v = get("account_email");
                    if v.is_empty() { None } else { Some(v) }
                },
                account_password: {
                    let v = get("account_password");
                    if v.is_empty() { None } else { Some(v) }
                },
                account_roles: if roles_raw.is_empty() {
                    None
                } else {
                    Some(
                        roles_raw
                            .split(';')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect(),
                    )
                },
            })
        };
        match attempt(row) {
            Ok(request) => {
                match create_employee(
                    user.clone(),
                    Extension(db.clone()),
                    Extension(clients.clone()),
                    Json(request),
                )
                .await
                {
                    Ok(_) => created += 1,
                    Err(e) => errors
                        .push(serde_json::json!({ "row": row_number, "error": e.to_string() })),
                }
            }
            Err(e) => errors.push(serde_json::json!({ "row": row_number, "error": e.to_string() })),
        }
    }

    Ok(Json(ApiResponse::new(serde_json::json!({
        "total": data_rows.len(),
        "created": created,
        "failed": errors.len(),
        "errors": errors,
    }))))
}

#[cfg(test)]
mod tests {
    use super::parse_csv;

    #[test]
    fn parses_quoted_fields_and_crlf() {
        let rows = parse_csv("a,b\r\n\"x,y\",\"he said \"\"hi\"\"\"\r\n1,2");
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[1][0], "x,y");
        assert_eq!(rows[1][1], "he said \"hi\"");
        assert_eq!(rows[2], vec!["1", "2"]);
    }
}
