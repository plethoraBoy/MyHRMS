use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

/// Fixed report presets. Executing a report never runs caller-supplied SQL:
/// the preset names a server-written query, always tenant-filtered.
pub(super) const REPORT_PRESETS: &[&str] = &[
    "employees_by_status",
    "employees_by_department",
    "hires_by_month",
    "leave_by_type",
    "open_tickets_by_priority",
    "payroll_cost_by_department",
    "recruitment_pipeline",
    "attendance_absences",
    "asset_utilization",
    "engagement_responses",
];

#[derive(Debug, Serialize, FromRow)]
pub(super) struct FormRow {
    pub id: Uuid,
    pub title: String,
    pub description: String,
    pub fields: Value,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SubmissionRow {
    pub id: Uuid,
    pub form_id: Uuid,
    pub submitted_by_user_id: Uuid,
    pub data: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SavedReportRow {
    pub id: Uuid,
    pub name: String,
    pub preset: String,
    pub filters: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct DashboardRow {
    pub id: Uuid,
    pub name: String,
    pub widgets: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct WorkflowRow {
    pub id: Uuid,
    pub name: String,
    pub subject_type: String,
    pub steps: Value,
    pub is_active: bool,
    pub version: i32,
    pub is_published: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct WorkflowInstanceRow {
    pub id: Uuid,
    pub workflow_id: Uuid,
    pub subject_type: String,
    pub subject_id: Option<Uuid>,
    pub subject_data: Value,
    pub current_step: i32,
    pub status: String,
    pub attempts: i32,
    pub max_attempts: i32,
    pub dead_lettered_at: Option<DateTime<Utc>>,
    pub last_error: Option<String>,
    pub due_at: Option<DateTime<Utc>>,
    pub overdue: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct WorkflowEventRow {
    pub id: Uuid,
    pub instance_id: Uuid,
    pub step_index: i32,
    pub action: String,
    pub actor_user_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct FormCreate {
    pub title: String,
    pub description: Option<String>,
    pub fields: Value,
}

#[derive(Debug, Deserialize)]
pub(super) struct SubmissionCreate {
    pub data: Value,
}

#[derive(Debug, Deserialize)]
pub(super) struct ReportCreate {
    pub name: String,
    pub preset: String,
    pub filters: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ReportExecute {
    pub preset: String,
    pub filters: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DashboardCreate {
    pub name: String,
    pub widgets: Value,
}

#[derive(Debug, Deserialize)]
pub(super) struct WorkflowCreate {
    pub name: String,
    pub subject_type: Option<String>,
    pub steps: Value,
}

#[derive(Debug, Deserialize)]
pub(super) struct InstanceCreate {
    pub subject_id: Option<Uuid>,
    pub subject_data: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AdvanceBody {
    pub action: String,
}

fn validate_form_fields(fields: &Value) -> ApiResult<()> {
    let items = fields
        .as_array()
        .ok_or_else(|| ApiError::Validation("fields must be a JSON array".into()))?;
    if items.is_empty() || items.len() > 50 {
        return Err(ApiError::Validation(
            "fields must contain 1-50 entries".into(),
        ));
    }
    for field in items {
        let key = field["key"].as_str().unwrap_or("");
        let ftype = field["type"].as_str().unwrap_or("");
        if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            return Err(ApiError::Validation("each field needs a valid key".into()));
        }
        if !matches!(ftype, "text" | "number" | "date" | "textarea" | "select") {
            return Err(ApiError::Validation(
                "field type must be text, number, date, textarea or select".into(),
            ));
        }
        if ftype == "select"
            && !field["options"]
                .as_array()
                .is_some_and(|options| !options.is_empty())
        {
            return Err(ApiError::Validation(
                "select fields need a non-empty options array".into(),
            ));
        }
    }
    Ok(())
}

pub(super) async fn create_form(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<FormCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<FormRow>>)> {
    require(&user, "documents.manage")?;
    validate_form_fields(&body.fields)?;
    let row = sqlx::query_as::<_, FormRow>(
        r#"INSERT INTO org.dynamic_forms (tenant_id, title, description, fields, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, title, description, fields, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.title, "title")?)
    .bind(body.description.unwrap_or_default())
    .bind(body.fields)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_forms(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<FormRow>>>> {
    require(&user, "documents.view")?;
    let rows = sqlx::query_as::<_, FormRow>(
        r#"SELECT id, title, description, fields, is_active, created_at
           FROM org.dynamic_forms WHERE tenant_id = $1 ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn submit_form(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SubmissionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SubmissionRow>>)> {
    // Any signed-in tenant user may submit; the form must be active and
    // required fields must be present. Managers read submissions separately.
    let form: Option<(Value, bool)> = sqlx::query_as(
        "SELECT fields, is_active FROM org.dynamic_forms WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (fields, is_active) = form.ok_or(ApiError::NotFound)?;
    if !is_active {
        return Err(ApiError::Conflict("form is not active".into()));
    }
    let data = body
        .data
        .as_object()
        .ok_or_else(|| ApiError::Validation("data must be a JSON object".into()))?;
    for field in fields.as_array().cloned().unwrap_or_default() {
        let required = field["required"].as_bool().unwrap_or(false);
        let key = field["key"].as_str().unwrap_or("");
        if required
            && !data
                .get(key)
                .is_some_and(|v| !v.is_null() && v.as_str().is_none_or(|s| !s.trim().is_empty()))
        {
            return Err(ApiError::Validation(format!("field {key} is required")));
        }
    }
    let row = sqlx::query_as::<_, SubmissionRow>(
        r#"INSERT INTO org.dynamic_form_submissions (tenant_id, form_id, submitted_by_user_id, data)
           VALUES ($1,$2,$3,$4)
           RETURNING id, form_id, submitted_by_user_id, data, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .bind(body.data)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_submissions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<SubmissionRow>>>> {
    require(&user, "documents.manage")?;
    let rows = sqlx::query_as::<_, SubmissionRow>(
        r#"SELECT id, form_id, submitted_by_user_id, data, created_at
           FROM org.dynamic_form_submissions WHERE tenant_id = $1 AND form_id = $2
           ORDER BY created_at DESC LIMIT 200"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn run_preset(
    db: &Db,
    tenant_id: Uuid,
    preset: &str,
    filters: &Value,
) -> ApiResult<Value> {
    let company_id = filters["company_id"]
        .as_str()
        .and_then(|s| Uuid::parse_str(s).ok());
    let rows: Vec<(String, f64)> = match preset {
        "employees_by_status" => sqlx::query_as(
            r#"SELECT status, count(*)::float8 FROM emp.employees
               WHERE tenant_id = $1 AND ($2::uuid IS NULL OR company_id = $2)
               GROUP BY status ORDER BY status"#,
        )
        .bind(tenant_id)
        .bind(company_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "employees_by_department" => sqlx::query_as(
            r#"SELECT COALESCE(d.name, 'Unassigned'), count(*)::float8
               FROM emp.employees e LEFT JOIN org.departments d ON d.id = e.department_id
               WHERE e.tenant_id = $1 AND ($2::uuid IS NULL OR e.company_id = $2)
               GROUP BY d.name ORDER BY 2 DESC"#,
        )
        .bind(tenant_id)
        .bind(company_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "hires_by_month" => sqlx::query_as(
            r#"SELECT to_char(date_trunc('month', joining_date), 'YYYY-MM'), count(*)::float8
               FROM emp.employees
               WHERE tenant_id = $1 AND ($2::uuid IS NULL OR company_id = $2)
                 AND joining_date >= CURRENT_DATE - INTERVAL '12 months'
               GROUP BY 1 ORDER BY 1"#,
        )
        .bind(tenant_id)
        .bind(company_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "leave_by_type" => sqlx::query_as(
            r#"SELECT lt.name || ' (' || r.status || ')', count(*)::float8
               FROM leave.leave_requests r JOIN leave.leave_types lt ON lt.id = r.leave_type_id
               WHERE r.tenant_id = $1 GROUP BY 1 ORDER BY 2 DESC"#,
        )
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "open_tickets_by_priority" => sqlx::query_as(
            r#"SELECT priority, count(*)::float8 FROM servicedesk.tickets
               WHERE tenant_id = $1 AND status IN ('open','in_progress')
               GROUP BY priority ORDER BY priority"#,
        )
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "payroll_cost_by_department" => sqlx::query_as(
            r#"SELECT COALESCE(d.name, 'Unassigned'), COALESCE(sum(p.net), 0)::float8
               FROM emp.employees e
               LEFT JOIN org.departments d ON d.id = e.department_id
               LEFT JOIN payroll.payslips p ON p.employee_id = e.id AND p.tenant_id = e.tenant_id
                 AND p.period_year * 12 + p.period_month = (
                   SELECT period_year * 12 + period_month FROM payroll.payslips
                   WHERE tenant_id = $1 ORDER BY period_year DESC, period_month DESC LIMIT 1)
               WHERE e.tenant_id = $1 AND ($2::uuid IS NULL OR e.company_id = $2)
               GROUP BY 1 ORDER BY 2 DESC"#,
        )
        .bind(tenant_id)
        .bind(company_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "recruitment_pipeline" => sqlx::query_as(
            r#"SELECT stage, count(*)::float8 FROM recruit.applications
               WHERE tenant_id = $1 GROUP BY stage ORDER BY stage"#,
        )
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "attendance_absences" => sqlx::query_as(
            r#"SELECT COALESCE(d.name, 'Unassigned'), count(*)::float8
               FROM att.attendance_records r
               JOIN emp.employees e ON e.id = r.employee_id AND e.tenant_id = r.tenant_id
               LEFT JOIN org.departments d ON d.id = e.department_id
               WHERE r.tenant_id = $1 AND r.status = 'absent'
                 AND r.work_date >= CURRENT_DATE - INTERVAL '90 days'
               GROUP BY 1 ORDER BY 2 DESC"#,
        )
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "asset_utilization" => sqlx::query_as(
            r#"SELECT status, count(*)::float8 FROM org.assets
               WHERE tenant_id = $1 GROUP BY status ORDER BY status"#,
        )
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        "engagement_responses" => sqlx::query_as(
            r#"SELECT s.title, count(r.id)::float8
               FROM perf.engagement_surveys s
               LEFT JOIN perf.engagement_responses r ON r.survey_id = s.id AND r.tenant_id = s.tenant_id
               WHERE s.tenant_id = $1 GROUP BY s.title ORDER BY 2 DESC"#,
        )
        .bind(tenant_id)
        .fetch_all(db)
        .await
        .map_err(map_db_error)?,
        other => {
            return Err(ApiError::Validation(format!(
                "unknown report preset: {other}"
            )));
        }
    };
    Ok(serde_json::json!({
        "preset": preset,
        "rows": rows
            .into_iter()
            .map(|(label, value)| serde_json::json!({ "label": label, "value": value }))
            .collect::<Vec<_>>(),
    }))
}

pub(super) async fn list_presets(user: AuthUser) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "reports.export")?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "presets": REPORT_PRESETS,
    }))))
}

pub(super) async fn execute_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ReportExecute>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "reports.export")?;
    let filters = body.filters.unwrap_or_else(|| serde_json::json!({}));
    Ok(Json(ApiResponse::new(
        run_preset(&db, user.tenant_id(), &body.preset, &filters).await?,
    )))
}

pub(super) async fn save_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<ReportCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SavedReportRow>>)> {
    require(&user, "reports.export")?;
    if !REPORT_PRESETS.contains(&body.preset.as_str()) {
        return Err(ApiError::Validation("unknown report preset".into()));
    }
    let row = sqlx::query_as::<_, SavedReportRow>(
        r#"INSERT INTO org.saved_reports (tenant_id, name, preset, filters, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, name, preset, filters, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(&body.preset)
    .bind(body.filters.unwrap_or_else(|| serde_json::json!({})))
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_saved_reports(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<SavedReportRow>>>> {
    require(&user, "reports.export")?;
    let rows = sqlx::query_as::<_, SavedReportRow>(
        r#"SELECT id, name, preset, filters, created_at FROM org.saved_reports
           WHERE tenant_id = $1 ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn execute_saved_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "reports.export")?;
    let row: Option<(String, Value)> = sqlx::query_as(
        "SELECT preset, filters FROM org.saved_reports WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let (preset, filters) = row.ok_or(ApiError::NotFound)?;
    Ok(Json(ApiResponse::new(
        run_preset(&db, user.tenant_id(), &preset, &filters).await?,
    )))
}

fn validate_widgets(widgets: &Value) -> ApiResult<()> {
    let items = widgets
        .as_array()
        .ok_or_else(|| ApiError::Validation("widgets must be a JSON array".into()))?;
    if items.len() > 12 {
        return Err(ApiError::Validation(
            "a dashboard may have at most 12 widgets".into(),
        ));
    }
    for widget in items {
        let preset = widget["preset"].as_str().unwrap_or("");
        if !REPORT_PRESETS.contains(&preset) {
            return Err(ApiError::Validation(format!(
                "unknown widget preset: {preset}"
            )));
        }
    }
    Ok(())
}

pub(super) async fn create_dashboard(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<DashboardCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<DashboardRow>>)> {
    require(&user, "reports.export")?;
    validate_widgets(&body.widgets)?;
    let row = sqlx::query_as::<_, DashboardRow>(
        r#"INSERT INTO org.dashboards (tenant_id, name, widgets, created_by_user_id)
           VALUES ($1,$2,$3,$4)
           RETURNING id, name, widgets, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.widgets)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_dashboards(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<DashboardRow>>>> {
    require(&user, "reports.export")?;
    let rows = sqlx::query_as::<_, DashboardRow>(
        r#"SELECT id, name, widgets, created_at FROM org.dashboards
           WHERE tenant_id = $1 ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn execute_dashboard(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Value>>> {
    require(&user, "reports.export")?;
    let widgets: Option<Value> =
        sqlx::query_scalar("SELECT widgets FROM org.dashboards WHERE id = $1 AND tenant_id = $2")
            .bind(id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    let widgets = widgets.ok_or(ApiError::NotFound)?;
    let mut results = Vec::new();
    for widget in widgets.as_array().cloned().unwrap_or_default() {
        let preset = widget["preset"].as_str().unwrap_or_default();
        let title = widget["title"].as_str().unwrap_or(preset).to_string();
        let result = run_preset(&db, user.tenant_id(), preset, &serde_json::json!({})).await?;
        results
            .push(serde_json::json!({ "title": title, "preset": preset, "rows": result["rows"] }));
    }
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "widgets": results }),
    )))
}

fn validate_steps(steps: &Value) -> ApiResult<()> {
    let items = steps
        .as_array()
        .ok_or_else(|| ApiError::Validation("steps must be a JSON array".into()))?;
    if items.is_empty() || items.len() > 20 {
        return Err(ApiError::Validation(
            "steps must contain 1-20 entries".into(),
        ));
    }
    for step in items {
        if step["permission"].as_str().unwrap_or("").trim().is_empty() {
            return Err(ApiError::Validation(
                "every workflow step needs a permission code".into(),
            ));
        }
    }
    Ok(())
}

pub(super) async fn create_workflow(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<WorkflowCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<WorkflowRow>>)> {
    require(&user, "documents.manage")?;
    validate_steps(&body.steps)?;
    let row = sqlx::query_as::<_, WorkflowRow>(
        r#"INSERT INTO org.workflow_definitions (tenant_id, name, subject_type, steps, created_by_user_id)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, name, subject_type, steps, is_active, version, is_published, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(body.subject_type.unwrap_or_else(|| "dynamic_form".into()))
    .bind(body.steps)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_workflows(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<WorkflowRow>>>> {
    require(&user, "documents.view")?;
    let rows = sqlx::query_as::<_, WorkflowRow>(
        r#"SELECT id, name, subject_type, steps, is_active, version, is_published, created_at
           FROM org.workflow_definitions WHERE tenant_id = $1 ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

const INSTANCE_SELECT: &str = r#"
    SELECT i.id, i.workflow_id, i.subject_type, i.subject_id, i.subject_data,
           i.current_step, i.status, i.attempts, i.max_attempts,
           i.dead_lettered_at, i.last_error,
           CASE WHEN i.status = 'running'
                THEN i.updated_at + (nullif(d.steps -> i.current_step ->> 'sla_hours', '')::int * interval '1 hour')
           END AS due_at,
           (i.status = 'running'
            AND d.steps -> i.current_step ->> 'sla_hours' IS NOT NULL
            AND i.updated_at + (nullif(d.steps -> i.current_step ->> 'sla_hours', '')::int * interval '1 hour') < now()) AS overdue,
           i.created_at, i.updated_at
    FROM org.workflow_instances i
    JOIN org.workflow_definitions d ON d.id = i.workflow_id
    WHERE i.tenant_id = $1
"#;

async fn fetch_instance(
    executor: impl sqlx::Executor<'_, Database = sqlx::Postgres>,
    tenant_id: Uuid,
    id: Uuid,
) -> ApiResult<WorkflowInstanceRow> {
    sqlx::query_as::<_, WorkflowInstanceRow>(sqlx::AssertSqlSafe(format!(
        "{INSTANCE_SELECT} AND i.id = $2"
    )))
    .bind(tenant_id)
    .bind(id)
    .fetch_optional(executor)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

async fn record_event(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    instance_id: Uuid,
    step_index: i32,
    action: &str,
    actor: Option<Uuid>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO org.workflow_step_events (tenant_id, instance_id, step_index, action, actor_user_id) \
         VALUES ($1,$2,$3,$4,$5)",
    )
    .bind(tenant_id)
    .bind(instance_id)
    .bind(step_index)
    .bind(action)
    .bind(actor)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Persists a failed step action: increments attempts, keeps the error and
/// dead-letters the instance once attempts reach max_attempts. The caller
/// commits the surrounding transaction before returning the error so the
/// retry state survives the failed request. `updated_at` is deliberately
/// untouched: it anchors the step's SLA clock, not retry noise.
async fn record_failed_attempt(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    instance_id: Uuid,
    step_index: i32,
    actor: Option<Uuid>,
    error: &str,
) -> Result<(i32, bool), sqlx::Error> {
    let (attempts, dead_lettered): (i32, bool) = sqlx::query_as(
        r#"UPDATE org.workflow_instances
           SET attempts = attempts + 1,
               last_error = $3,
               dead_lettered_at = CASE
                   WHEN attempts + 1 >= max_attempts THEN now()
                   ELSE dead_lettered_at
               END
           WHERE id = $1 AND tenant_id = $2
           RETURNING attempts, dead_lettered_at IS NOT NULL"#,
    )
    .bind(instance_id)
    .bind(tenant_id)
    .bind(error)
    .fetch_one(&mut **tx)
    .await?;
    record_event(tx, tenant_id, instance_id, step_index, "failed", actor).await?;
    Ok((attempts, dead_lettered))
}

/// Publishes a workflow definition (bumps its version). Instances can only be
/// started from published definitions, so edits never change running flows.
pub(super) async fn publish_workflow(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<WorkflowRow>>> {
    require(&user, "documents.manage")?;
    let updated = sqlx::query(
        "UPDATE org.workflow_definitions SET is_published = true, version = version + 1 \
         WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, WorkflowRow>(
        r#"SELECT id, name, subject_type, steps, is_active, version, is_published, created_at
           FROM org.workflow_definitions WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn start_instance(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<InstanceCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<WorkflowInstanceRow>>)> {
    require(&user, "documents.view")?;
    let def: Option<(String, bool)> = sqlx::query_as(
        "SELECT subject_type, is_published FROM org.workflow_definitions \
         WHERE id = $1 AND tenant_id = $2 AND is_active",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let Some((subject_type, is_published)) = def else {
        return Err(ApiError::NotFound);
    };
    if !is_published {
        return Err(ApiError::Conflict("workflow is not published yet".into()));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let instance_id: Uuid = sqlx::query_scalar(
        r#"INSERT INTO org.workflow_instances
           (tenant_id, workflow_id, subject_type, subject_id, subject_data, started_by_user_id)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(subject_type)
    .bind(body.subject_id)
    .bind(body.subject_data.unwrap_or_else(|| serde_json::json!({})))
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    record_event(
        &mut tx,
        user.tenant_id(),
        instance_id,
        0,
        "started",
        Some(user.user_id()),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    let row = fetch_instance(&db, user.tenant_id(), instance_id).await?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_instances(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<WorkflowInstanceRow>>>> {
    require(&user, "documents.view")?;
    let rows = sqlx::query_as::<_, WorkflowInstanceRow>(sqlx::AssertSqlSafe(format!(
        "{INSTANCE_SELECT} ORDER BY i.created_at DESC LIMIT 200"
    )))
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn instance_history(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<WorkflowEventRow>>>> {
    require(&user, "documents.view")?;
    let _ = fetch_instance(&db, user.tenant_id(), id).await?;
    let rows = sqlx::query_as::<_, WorkflowEventRow>(
        r#"SELECT id, instance_id, step_index, action, actor_user_id, created_at
           FROM org.workflow_step_events WHERE tenant_id = $1 AND instance_id = $2
           ORDER BY created_at, id"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

fn condition_met(step: &Value, subject_data: &Value) -> bool {
    match step.get("condition") {
        None => true,
        Some(condition) => {
            let field = condition["field"].as_str().unwrap_or("");
            let expected = &condition["equals"];
            subject_data
                .get(field)
                .is_some_and(|actual| actual == expected)
        }
    }
}

/// Instance row locked for an advance: workflow id, current step, status,
/// subject data, step timestamp (SLA basis) and dead-letter mark.
type LockedInstanceRow = (
    Uuid,
    i32,
    String,
    Value,
    DateTime<Utc>,
    Option<DateTime<Utc>>,
);

/// Advances one instance. Steps whose `condition` ({field, equals} against
/// the instance subject_data) does not match are skipped and recorded.
/// The caller must hold the current step's permission — unless the step is
/// SLA-overdue and the caller is elevated (escalation path). Every outcome
/// is written to the step-event history inside the same transaction.
/// A denied step action is a retryable failure: attempts grow, and at
/// max_attempts the instance is dead-lettered until it is replayed.
pub(super) async fn advance_instance(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<AdvanceBody>,
) -> ApiResult<Json<ApiResponse<WorkflowInstanceRow>>> {
    let action = body.action.trim().to_lowercase();
    if action != "approve" && action != "reject" {
        return Err(ApiError::Validation(
            "action must be approve or reject".into(),
        ));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row: Option<LockedInstanceRow> = sqlx::query_as(
        r#"SELECT i.workflow_id, i.current_step, i.status, i.subject_data, i.updated_at,
                  i.dead_lettered_at
           FROM org.workflow_instances i
           WHERE i.id = $1 AND i.tenant_id = $2 FOR UPDATE OF i"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some((workflow_id, current_step, status, subject_data, updated_at, dead_lettered_at)) = row
    else {
        return Err(ApiError::NotFound);
    };
    if dead_lettered_at.is_some() {
        return Err(ApiError::Conflict(
            "workflow instance is dead-lettered; replay it before advancing".into(),
        ));
    }
    if status != "running" {
        return Err(ApiError::Conflict(format!(
            "workflow instance is already {status}"
        )));
    }
    let steps: Value = sqlx::query_scalar(
        "SELECT steps FROM org.workflow_definitions WHERE id = $1 AND tenant_id = $2",
    )
    .bind(workflow_id)
    .bind(user.tenant_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let step_list = steps.as_array().cloned().unwrap_or_default();

    // Skip conditional steps that do not apply to this subject.
    let mut idx = current_step as usize;
    while idx < step_list.len() && !condition_met(&step_list[idx], &subject_data) {
        record_event(&mut tx, user.tenant_id(), id, idx as i32, "skipped", None)
            .await
            .map_err(map_db_error)?;
        idx += 1;
    }
    if idx >= step_list.len() {
        sqlx::query(
            "UPDATE org.workflow_instances SET current_step = $3, status = 'completed', \
             attempts = 0, last_error = NULL, updated_at = now() \
             WHERE id = $1 AND tenant_id = $2",
        )
        .bind(id)
        .bind(user.tenant_id())
        .bind(idx as i32)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        record_event(
            &mut tx,
            user.tenant_id(),
            id,
            idx as i32,
            "completed",
            Some(user.user_id()),
        )
        .await
        .map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        return Ok(Json(ApiResponse::new(
            fetch_instance(&db, user.tenant_id(), id).await?,
        )));
    }

    let step = &step_list[idx];
    let needed = step["permission"].as_str().unwrap_or("");
    let sla_hours = step["sla_hours"].as_i64();
    let overdue =
        sla_hours.is_some_and(|hours| updated_at + chrono::Duration::hours(hours) < Utc::now());
    if !user.has(needed) && !(overdue && is_elevated(&user.0.roles)) {
        // A denied step action is a failed attempt, not a silent no-op: keep
        // the retry state even though the request returns an error.
        let error = format!("permission {needed} required for step {idx}");
        let (attempts, dead_lettered) = record_failed_attempt(
            &mut tx,
            user.tenant_id(),
            id,
            idx as i32,
            Some(user.user_id()),
            &error,
        )
        .await
        .map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        if dead_lettered {
            return Err(ApiError::Conflict(format!(
                "workflow instance dead-lettered after {attempts} failed attempts: {error}"
            )));
        }
        return Err(ApiError::Forbidden);
    }

    if action == "reject" {
        record_event(
            &mut tx,
            user.tenant_id(),
            id,
            idx as i32,
            "rejected",
            Some(user.user_id()),
        )
        .await
        .map_err(map_db_error)?;
        sqlx::query(
            "UPDATE org.workflow_instances SET status = 'cancelled', \
             attempts = 0, last_error = NULL, updated_at = now() \
             WHERE id = $1 AND tenant_id = $2",
        )
        .bind(id)
        .bind(user.tenant_id())
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
        tx.commit().await.map_err(map_db_error)?;
        return Ok(Json(ApiResponse::new(
            fetch_instance(&db, user.tenant_id(), id).await?,
        )));
    }

    record_event(
        &mut tx,
        user.tenant_id(),
        id,
        idx as i32,
        "approved",
        Some(user.user_id()),
    )
    .await
    .map_err(map_db_error)?;
    let mut next = idx + 1;
    while next < step_list.len() && !condition_met(&step_list[next], &subject_data) {
        record_event(&mut tx, user.tenant_id(), id, next as i32, "skipped", None)
            .await
            .map_err(map_db_error)?;
        next += 1;
    }
    let new_status = if next >= step_list.len() {
        "completed"
    } else {
        "running"
    };
    sqlx::query(
        "UPDATE org.workflow_instances SET current_step = $3, status = $4, \
         attempts = 0, last_error = NULL, updated_at = now() \
         WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(next as i32)
    .bind(new_status)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if new_status == "completed" {
        record_event(
            &mut tx,
            user.tenant_id(),
            id,
            next as i32,
            "completed",
            Some(user.user_id()),
        )
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        fetch_instance(&db, user.tenant_id(), id).await?,
    )))
}

/// Dead-lettered instances of the caller's tenant, newest failure first.
pub(super) async fn list_dead_letters(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<WorkflowInstanceRow>>>> {
    require(&user, "documents.view")?;
    let rows = sqlx::query_as::<_, WorkflowInstanceRow>(sqlx::AssertSqlSafe(format!(
        "{INSTANCE_SELECT} AND i.dead_lettered_at IS NOT NULL \
         ORDER BY i.dead_lettered_at DESC LIMIT 200"
    )))
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

/// Puts a dead-lettered instance back into service: attempts reset, the
/// dead-letter mark and last error are cleared. The step does not move, so the
/// instance is ready to be advanced again by a permitted caller.
pub(super) async fn replay_instance(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<WorkflowInstanceRow>>> {
    require(&user, "documents.manage")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row: Option<(Option<DateTime<Utc>>, i32)> = sqlx::query_as(
        "SELECT dead_lettered_at, current_step FROM org.workflow_instances \
         WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let Some((dead_lettered_at, current_step)) = row else {
        return Err(ApiError::NotFound);
    };
    if dead_lettered_at.is_none() {
        return Err(ApiError::Conflict(
            "workflow instance is not dead-lettered".into(),
        ));
    }
    sqlx::query(
        "UPDATE org.workflow_instances \
         SET attempts = 0, dead_lettered_at = NULL, last_error = NULL \
         WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    record_event(
        &mut tx,
        user.tenant_id(),
        id,
        current_step,
        "replayed",
        Some(user.user_id()),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        fetch_instance(&db, user.tenant_id(), id).await?,
    )))
}

#[cfg(test)]
mod tests {
    use super::{REPORT_PRESETS, validate_form_fields, validate_steps, validate_widgets};
    use serde_json::json;

    #[test]
    fn presets_are_the_fixed_catalogue() {
        assert!(REPORT_PRESETS.contains(&"employees_by_status"));
        assert!(!REPORT_PRESETS.contains(&"drop table users"));
    }

    #[test]
    fn form_and_step_shapes_are_validated() {
        assert!(validate_form_fields(&json!([{ "key": "name", "type": "text" }])).is_ok());
        assert!(validate_form_fields(&json!([{ "key": "bad-key", "type": "text" }])).is_err());
        assert!(validate_form_fields(&json!([{ "key": "s", "type": "select" }])).is_err());
        assert!(validate_steps(&json!([{ "permission": "leave.approve" }])).is_ok());
        assert!(validate_steps(&json!([{ "label": "No permission" }])).is_err());
        assert!(validate_widgets(&json!([{ "preset": "hires_by_month" }])).is_ok());
        assert!(validate_widgets(&json!([{ "preset": "arbitrary_sql" }])).is_err());
    }
}
