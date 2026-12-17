use std::collections::{BTreeMap, HashMap, HashSet};

use axum::Json;
use axum::extract::Extension;
use chrono::NaiveDate;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use serde::Deserialize;
use sqlx::types::Json as SqlxJson;
use uuid::Uuid;

use super::Clients;
use super::dto::{CreateEmployeeRequest, Employee};
use super::employees::{
    compensate_login, ensure_company_in_tenant, fetch_max_employees, provision_login,
    validate_employee_input,
};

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

struct ImportRow {
    row_number: usize,
    request: Option<CreateEmployeeRequest>,
    validated: Option<super::employees::ValidatedEmployee>,
    user_id: Option<Uuid>,
    error: Option<String>,
    created: bool,
}

impl ImportRow {
    fn fail(&mut self, message: impl Into<String>) {
        if self.error.is_none() {
            self.error = Some(message.into());
        }
        self.created = false;
    }

    fn is_candidate(&self) -> bool {
        self.error.is_none() && self.request.is_some() && self.validated.is_some()
    }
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

    let tenant_id = user.tenant_id();
    let mut parsed: Vec<ImportRow> = Vec::with_capacity(data_rows.len());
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
        let mut slot = ImportRow {
            row_number,
            request: None,
            validated: None,
            user_id: None,
            error: None,
            created: false,
        };
        match attempt(row) {
            Ok(request) => match validate_employee_input(&request) {
                Ok(validated) => {
                    slot.request = Some(request);
                    slot.validated = Some(validated);
                }
                Err(e) => slot.fail(e.to_string()),
            },
            Err(e) => slot.fail(e.to_string()),
        }
        parsed.push(slot);
    }

    let client = reqwest::Client::new();

    // Validate each distinct company once instead of once per CSV row.
    let mut by_company: BTreeMap<Uuid, Vec<usize>> = BTreeMap::new();
    for (index, row) in parsed.iter().enumerate() {
        if row.is_candidate()
            && let Some(request) = &row.request
        {
            by_company
                .entry(request.company_id)
                .or_default()
                .push(index);
        }
    }
    for (company_id, indices) in by_company {
        if let Err(e) = ensure_company_in_tenant(&client, &clients, tenant_id, company_id).await {
            let message = e.to_string();
            for index in indices {
                parsed[index].fail(message.clone());
            }
        }
    }

    // Plan limits are tenant-wide: fetch once for the whole import.
    let mut max_employees: Option<i64> = None;
    if parsed.iter().any(ImportRow::is_candidate) {
        match fetch_max_employees(&client, &clients, tenant_id).await {
            Ok(limit) => max_employees = limit,
            Err(e) => {
                let message = e.to_string();
                for row in &mut parsed {
                    if row.is_candidate() {
                        row.fail(message.clone());
                    }
                }
            }
        }
    }

    // Set-based manager existence check.
    let manager_ids: Vec<Uuid> = parsed
        .iter()
        .filter(|row| row.is_candidate())
        .filter_map(|row| row.request.as_ref().and_then(|request| request.manager_id))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if !manager_ids.is_empty() {
        match sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM emp.employees WHERE tenant_id = $1 AND id = ANY($2)",
        )
        .bind(tenant_id)
        .bind(&manager_ids)
        .fetch_all(&db)
        .await
        {
            Ok(ids) => {
                let found: HashSet<Uuid> = ids.into_iter().collect();
                for row in &mut parsed {
                    if !row.is_candidate() {
                        continue;
                    }
                    let manager_id = row.request.as_ref().and_then(|request| request.manager_id);
                    if let Some(manager_id) = manager_id
                        && !found.contains(&manager_id)
                    {
                        row.fail("manager not found in your tenant");
                    }
                }
            }
            Err(e) => {
                let message = map_db_error(e).to_string();
                for row in &mut parsed {
                    if !row.is_candidate() {
                        continue;
                    }
                    if row
                        .request
                        .as_ref()
                        .and_then(|request| request.manager_id)
                        .is_some()
                    {
                        row.fail(message.clone());
                    }
                }
            }
        }
    }

    // Set-based department check; rows need the department to belong to their
    // own company.
    let department_ids: Vec<Uuid> = parsed
        .iter()
        .filter(|row| row.is_candidate())
        .filter_map(|row| {
            row.request
                .as_ref()
                .and_then(|request| request.department_id)
        })
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if !department_ids.is_empty() {
        match sqlx::query_as::<_, (Uuid, Uuid)>(
            "SELECT id, company_id FROM org.departments WHERE tenant_id = $1 AND id = ANY($2)",
        )
        .bind(tenant_id)
        .bind(&department_ids)
        .fetch_all(&db)
        .await
        {
            Ok(found) => {
                let company_by_department: HashMap<Uuid, Uuid> = found.into_iter().collect();
                for row in &mut parsed {
                    if !row.is_candidate() {
                        continue;
                    }
                    let Some(request) = row.request.as_ref() else {
                        continue;
                    };
                    if let Some(department_id) = request.department_id
                        && company_by_department.get(&department_id) != Some(&request.company_id)
                    {
                        row.fail("department not found in this company");
                    }
                }
            }
            Err(e) => {
                let message = map_db_error(e).to_string();
                for row in &mut parsed {
                    if !row.is_candidate() {
                        continue;
                    }
                    if row
                        .request
                        .as_ref()
                        .and_then(|request| request.department_id)
                        .is_some()
                    {
                        row.fail(message.clone());
                    }
                }
            }
        }
    }

    // Login accounts live in another database, so they are provisioned per
    // row; rows that later fail insertion are compensated below.
    for row in &mut parsed {
        if !row.is_candidate() {
            continue;
        }
        let result = {
            let request = row.request.as_ref().expect("candidate has a request");
            let validated = row.validated.as_ref().expect("candidate is validated");
            provision_login(
                &client,
                &clients,
                tenant_id,
                request,
                &validated.first_name,
                &validated.last_name,
            )
            .await
        };
        match result {
            Ok(user_id) => row.user_id = user_id,
            Err(e) => row.fail(e.to_string()),
        }
    }

    let active_indices: Vec<usize> = parsed
        .iter()
        .enumerate()
        .filter(|(_, row)| row.is_candidate())
        .map(|(index, _)| index)
        .collect();
    let mut compensate: Vec<Uuid> = Vec::new();

    if !active_indices.is_empty() {
        // One transaction for the whole batch: the per-tenant advisory lock
        // serializes seat-limit checks, duplicates are resolved in CSV order,
        // and the rows/history/outbox writes are set-based.
        let outcome: Result<usize, String> = async {
            let mut tx = db.begin().await.map_err(|e| map_db_error(e).to_string())?;
            sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
                .bind(format!("emp_seats:{tenant_id}"))
                .execute(&mut *tx)
                .await
                .map_err(|e| map_db_error(e).to_string())?;

            let numbers: Vec<String> = active_indices
                .iter()
                .map(|&index| {
                    parsed[index]
                        .validated
                        .as_ref()
                        .expect("candidate is validated")
                        .employee_number
                        .clone()
                })
                .collect();
            let existing: HashSet<String> = sqlx::query_scalar(
                "SELECT employee_number FROM emp.employees WHERE tenant_id = $1 AND employee_number = ANY($2)",
            )
            .bind(tenant_id)
            .bind(&numbers)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| map_db_error(e).to_string())?
            .into_iter()
            .collect();
            let mut active_count: i64 = sqlx::query_scalar(
                "SELECT count(*) FROM emp.employees WHERE tenant_id = $1 AND status IN ('active', 'probation')",
            )
            .bind(tenant_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| map_db_error(e).to_string())?;

            let mut accepted: Vec<usize> = Vec::new();
            let mut seen_numbers: HashSet<String> = HashSet::new();
            for &index in &active_indices {
                let number = parsed[index]
                    .validated
                    .as_ref()
                    .expect("candidate is validated")
                    .employee_number
                    .clone();
                if max_employees.is_some_and(|cap| active_count >= cap) {
                    parsed[index].fail(
                        "employee limit reached for this plan; upgrade the subscription to add more",
                    );
                    if let Some(uid) = parsed[index].user_id.take() {
                        compensate.push(uid);
                    }
                    continue;
                }
                if existing.contains(&number) || !seen_numbers.insert(number) {
                    parsed[index].fail("a record with these unique values already exists");
                    if let Some(uid) = parsed[index].user_id.take() {
                        compensate.push(uid);
                    }
                    continue;
                }
                active_count += 1;
                accepted.push(index);
            }
            if accepted.is_empty() {
                tx.commit().await.map_err(|e| map_db_error(e).to_string())?;
                return Ok(0);
            }

            let user_ids: Vec<Option<Uuid>> =
                accepted.iter().map(|&index| parsed[index].user_id).collect();
            let employee_numbers: Vec<String> = accepted
                .iter()
                .map(|&index| {
                    parsed[index]
                        .validated
                        .as_ref()
                        .expect("candidate is validated")
                        .employee_number
                        .clone()
                })
                .collect();
            let first_names: Vec<String> = accepted
                .iter()
                .map(|&index| {
                    parsed[index]
                        .validated
                        .as_ref()
                        .expect("candidate is validated")
                        .first_name
                        .clone()
                })
                .collect();
            let middle_names: Vec<Option<String>> = accepted
                .iter()
                .map(|&index| parsed[index].request.as_ref().expect("candidate has a request").middle_name.clone())
                .collect();
            let last_names: Vec<String> = accepted
                .iter()
                .map(|&index| {
                    parsed[index]
                        .validated
                        .as_ref()
                        .expect("candidate is validated")
                        .last_name
                        .clone()
                })
                .collect();
            let dates_of_birth: Vec<Option<NaiveDate>> = accepted
                .iter()
                .map(|&index| parsed[index].request.as_ref().expect("candidate has a request").date_of_birth)
                .collect();
            let joining_dates: Vec<NaiveDate> = accepted
                .iter()
                .map(|&index| parsed[index].request.as_ref().expect("candidate has a request").joining_date)
                .collect();
            let employment_types: Vec<String> = accepted
                .iter()
                .map(|&index| {
                    parsed[index]
                        .request
                        .as_ref()
                        .expect("candidate has a request")
                        .employment_type
                        .clone()
                        .unwrap_or_else(|| "full_time".into())
                })
                .collect();
            let designations: Vec<String> = accepted
                .iter()
                .map(|&index| {
                    parsed[index]
                        .validated
                        .as_ref()
                        .expect("candidate is validated")
                        .designation
                        .clone()
                })
                .collect();
            let company_ids: Vec<Uuid> = accepted
                .iter()
                .map(|&index| {
                    parsed[index]
                        .request
                        .as_ref()
                        .expect("candidate has a request")
                        .company_id
                })
                .collect();
            let department_ids: Vec<Option<Uuid>> = accepted
                .iter()
                .map(|&index| parsed[index].request.as_ref().expect("candidate has a request").department_id)
                .collect();
            let manager_ids: Vec<Option<Uuid>> = accepted
                .iter()
                .map(|&index| parsed[index].request.as_ref().expect("candidate has a request").manager_id)
                .collect();

            let inserted: Vec<Employee> = sqlx::query_as(
                r#"INSERT INTO emp.employees
                   (tenant_id, user_id, employee_number, first_name, middle_name, last_name,
                    date_of_birth, joining_date, employment_type, designation, company_id,
                    department_id, manager_id)
                   SELECT $1, u.user_id, u.employee_number, u.first_name, u.middle_name, u.last_name,
                          u.date_of_birth, u.joining_date, u.employment_type, u.designation, u.company_id,
                          u.department_id, u.manager_id
                   FROM UNNEST($2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[],
                               $7::date[], $8::date[], $9::text[], $10::text[], $11::uuid[],
                               $12::uuid[], $13::uuid[])
                     AS u(user_id, employee_number, first_name, middle_name, last_name,
                          date_of_birth, joining_date, employment_type, designation, company_id,
                          department_id, manager_id)
                   ON CONFLICT (tenant_id, employee_number) DO NOTHING
                   RETURNING id, tenant_id, user_id, employee_number, first_name, middle_name,
                             last_name, date_of_birth, joining_date, employment_type, status,
                             designation, company_id, department_id, manager_id, created_at"#,
            )
            .bind(tenant_id)
            .bind(&user_ids)
            .bind(&employee_numbers)
            .bind(&first_names)
            .bind(&middle_names)
            .bind(&last_names)
            .bind(&dates_of_birth)
            .bind(&joining_dates)
            .bind(&employment_types)
            .bind(&designations)
            .bind(&company_ids)
            .bind(&department_ids)
            .bind(&manager_ids)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| map_db_error(e).to_string())?;

            let mut by_number: HashMap<String, Employee> = inserted
                .into_iter()
                .map(|employee| (employee.employee_number.clone(), employee))
                .collect();
            let mut inserted_employees: Vec<Employee> = Vec::with_capacity(accepted.len());
            for &index in &accepted {
                let number = parsed[index]
                    .validated
                    .as_ref()
                    .expect("candidate is validated")
                    .employee_number
                    .clone();
                match by_number.remove(&number) {
                    Some(employee) => {
                        parsed[index].created = true;
                        inserted_employees.push(employee);
                    }
                    None => {
                        parsed[index].fail("a record with these unique values already exists");
                        if let Some(uid) = parsed[index].user_id.take() {
                            compensate.push(uid);
                        }
                    }
                }
            }
            if inserted_employees.is_empty() {
                tx.commit().await.map_err(|e| map_db_error(e).to_string())?;
                return Ok(0);
            }

            let history_ids: Vec<Uuid> = inserted_employees.iter().map(|e| e.id).collect();
            let snapshots: Vec<SqlxJson<Employee>> = inserted_employees
                .iter()
                .cloned()
                .map(SqlxJson)
                .collect();
            let effective_dates: Vec<NaiveDate> =
                inserted_employees.iter().map(|e| e.joining_date).collect();
            sqlx::query(
                r#"INSERT INTO emp.employment_history
                   (tenant_id, employee_id, change_type, snapshot, effective_from)
                   SELECT $1, h.employee_id, 'create', h.snapshot, h.effective_from
                   FROM UNNEST($2::uuid[], $3::jsonb[], $4::date[])
                     AS h(employee_id, snapshot, effective_from)"#,
            )
            .bind(tenant_id)
            .bind(&history_ids)
            .bind(&snapshots)
            .bind(&effective_dates)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e).to_string())?;

            let event_payloads: Vec<SqlxJson<serde_json::Value>> = inserted_employees
                .iter()
                .map(|employee| {
                    SqlxJson(serde_json::json!({
                        "employee_id": employee.id,
                        "number": employee.employee_number,
                    }))
                })
                .collect();
            sqlx::query(
                r#"INSERT INTO shared.outbox_events
                   (tenant_id, aggregate_type, aggregate_id, event_type, payload)
                   SELECT $1, 'employee', e.aggregate_id, 'employee.created', e.payload
                   FROM UNNEST($2::uuid[], $3::jsonb[]) AS e(aggregate_id, payload)"#,
            )
            .bind(tenant_id)
            .bind(&history_ids)
            .bind(&event_payloads)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e).to_string())?;

            let inserted_count = inserted_employees.len();
            tx.commit().await.map_err(|e| map_db_error(e).to_string())?;
            Ok(inserted_count)
        }
        .await;

        if let Err(message) = outcome {
            // The transaction rolled back (or failed to commit): every row that
            // had not already failed in-batch is now a per-row failure too.
            for row in &mut parsed {
                if row.is_candidate() {
                    row.fail(message.clone());
                    if let Some(uid) = row.user_id.take() {
                        compensate.push(uid);
                    }
                }
            }
        }
    }

    for uid in compensate {
        compensate_login(&clients, Some(uid), tenant_id).await;
    }

    let created = parsed
        .iter()
        .filter(|row| row.created && row.error.is_none())
        .count();
    let errors: Vec<serde_json::Value> = parsed
        .iter()
        .filter_map(|row| {
            row.error
                .as_ref()
                .map(|error| serde_json::json!({ "row": row.row_number, "error": error }))
        })
        .collect();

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
