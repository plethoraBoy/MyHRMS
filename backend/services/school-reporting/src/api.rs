use axum::body::{Body, to_bytes};
use axum::extract::{Extension, Path, Query, Request};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::sync::Arc;
use uuid::Uuid;

/// Shared state for the legacy report-builder proxy (see `proxy_reports`).
/// Defined here (library crate) so both the binary and handlers can use it.
pub struct AppState {
    pub http: reqwest::Client,
    pub org_url: String,
}

#[derive(Deserialize)]
pub struct ReportFilter {
    #[serde(default)]
    pub from: Option<NaiveDate>,
    #[serde(default)]
    pub to: Option<NaiveDate>,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub academic_year_id: Option<Uuid>,
    #[serde(default)]
    pub class_id: Option<Uuid>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    #[serde(default)]
    pub per_page: Option<i64>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct DashboardAggregate {
    pub total_institutions: i64,
    pub active_academic_years: i64,
    pub total_students: i64,
    pub students_screened: i64,
    pub upcoming_health_camps: i64,
    pub open_op_cases: i64,
    pub completed_assessments: i64,
    pub low_stock_medicines: i64,
    pub expiring_batches: i64,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct InstitutionOverviewRow {
    pub institution_id: Uuid,
    pub institution_name: String,
    pub institution_code: String,
    pub total_students: i64,
    pub total_staff: i64,
    pub total_camps: i64,
    pub total_op_cases: i64,
    pub active_academic_years: i64,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct HealthRoomRow {
    pub date: NaiveDate,
    pub op_cases_opened: i64,
    pub op_cases_closed: i64,
    pub assessments_done: i64,
    pub students_seen: i64,
    pub referrals: i64,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct HealthCampRow {
    pub camp_id: Uuid,
    pub camp_name: String,
    pub camp_code: String,
    pub camp_date: NaiveDate,
    pub total_participants: i64,
    pub screened: i64,
    pub referred: i64,
    pub status: String,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct MedicineRow {
    pub medicine_id: Uuid,
    pub medicine_name: String,
    pub category: Option<String>,
    pub total_stock: i64,
    pub min_threshold: i32,
    pub is_low_stock: bool,
    pub expiring_soon: bool,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct ExportJob {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub report_type: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
    pub download_url: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateExportJob {
    pub report_type: String,
    #[serde(default)]
    pub format: Option<String>,
}

async fn audit(
    db: &Db,
    actor: Uuid,
    tenant_id: Uuid,
    action: &str,
    entity_type: &str,
    entity_id: Option<Uuid>,
    metadata: serde_json::Value,
) {
    if let Err(e) = sqlx::query(
        "INSERT INTO shared.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(tenant_id)
    .bind(actor)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(serde_json::to_value(&metadata).unwrap_or_default())
    .execute(db)
    .await
    {
        tracing::error!(%e, action, "audit write failed");
    }
}

async fn emit_event<'e, E>(
    executor: E,
    tenant_id: Uuid,
    aggregate_type: &str,
    aggregate_id: Uuid,
    event_type: &str,
    payload: serde_json::Value,
) -> ApiResult<()>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    enqueue_event(
        executor,
        tenant_id,
        aggregate_type,
        aggregate_id,
        event_type,
        payload,
    )
    .await
    .map_err(map_db_error)
}

// ---------------------------------------------------------------- dashboard

async fn get_dashboard(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<DashboardAggregate>>> {
    require(&user, "school.dashboard.view")?;

    let total_institutions: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.institutions WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let active_academic_years: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.academic_years WHERE tenant_id = $1 AND is_active = true",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let total_students: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.students WHERE tenant_id = $1 AND status = 'active'",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let students_screened: i64 = sqlx::query_scalar(
        "SELECT count(DISTINCT student_id_ref) FROM school.health_assessments WHERE tenant_id = $1 AND status = 'published'",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let upcoming_health_camps: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.health_camps WHERE tenant_id = $1 AND status IN ('scheduled', 'in_progress')",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let open_op_cases: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.op_cases WHERE tenant_id = $1 AND status IN ('open', 'in_treatment')",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let completed_assessments: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.health_assessments WHERE tenant_id = $1 AND status = 'published'",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let low_stock_medicines: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.stock_balances sb JOIN school.medicines m ON m.id = sb.medicine_id AND m.tenant_id = sb.tenant_id WHERE sb.tenant_id = $1 AND sb.quantity <= m.min_stock_threshold AND m.is_active = true",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let expiring_batches: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.medicine_batches WHERE tenant_id = $1 AND expiry_date <= CURRENT_DATE + interval '30 days' AND expiry_date >= CURRENT_DATE AND is_active = true",
    )
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    let result = DashboardAggregate {
        total_institutions,
        active_academic_years,
        total_students,
        students_screened,
        upcoming_health_camps,
        open_op_cases,
        completed_assessments,
        low_stock_medicines,
        expiring_batches,
    };

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.dashboard.viewed",
        "dashboard",
        None,
        serde_json::json!({}),
    )
    .await;

    Ok(Json(ApiResponse::new(result)))
}

// ---------------------------------------------------------- institution report

async fn get_institution_overview(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ReportFilter>,
) -> ApiResult<Json<ApiResponse<Vec<InstitutionOverviewRow>>>> {
    require(&user, "school.reports.view")?;

    // HRMS employees are not mapped to school institutions, so total_staff is
    // reported as 0 rather than guessing an affiliation.
    let rows: Vec<InstitutionOverviewRow> = sqlx::query_as(
        "SELECT i.id as institution_id, i.name as institution_name, i.code as institution_code, \
         COALESCE(s.cnt, 0) as total_students, \
         0::bigint as total_staff, \
         COALESCE(c.cnt, 0) as total_camps, \
         COALESCE(o.cnt, 0) as total_op_cases, \
         COALESCE(ay.cnt, 0) as active_academic_years \
         FROM school.institutions i \
         LEFT JOIN (SELECT institution_id, count(*) as cnt FROM school.students WHERE tenant_id = $1 AND status = 'active' GROUP BY institution_id) s ON s.institution_id = i.id \
         LEFT JOIN (SELECT institution_id, count(*) as cnt FROM school.health_camps WHERE tenant_id = $1 GROUP BY institution_id) c ON c.institution_id = i.id \
         LEFT JOIN (SELECT institution_id, count(*) as cnt FROM school.op_cases WHERE tenant_id = $1 GROUP BY institution_id) o ON o.institution_id = i.id \
         LEFT JOIN (SELECT institution_id, count(*) as cnt FROM school.academic_years WHERE tenant_id = $1 AND is_active = true GROUP BY institution_id) ay ON ay.institution_id = i.id \
         WHERE i.tenant_id = $1 AND i.status = 'active' \
           AND ($2::uuid IS NULL OR i.id = $2) \
         ORDER BY i.name",
    )
    .bind(user.tenant_id())
    .bind(params.institution_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

// ------------------------------------------------------------ health room

async fn get_health_room_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ReportFilter>,
) -> ApiResult<Json<ApiResponse<Vec<HealthRoomRow>>>> {
    require(&user, "school.health_records.view")?;

    let from = params
        .from
        .unwrap_or_else(|| chrono::Utc::now().date_naive() - chrono::Duration::days(30));
    let to = params.to.unwrap_or_else(|| chrono::Utc::now().date_naive());

    let rows: Vec<HealthRoomRow> = sqlx::query_as(
        "SELECT gs.day::date as date, \
         COALESCE(op.opened, 0) as op_cases_opened, \
         COALESCE(opc.closed, 0) as op_cases_closed, \
         COALESCE(a.done, 0) as assessments_done, \
         COALESCE(a.done, 0) as students_seen, \
         COALESCE(r.cnt, 0) as referrals \
         FROM generate_series($1, $2, interval '1 day') AS gs(day) \
         LEFT JOIN (SELECT visit_date::date as d, count(*) as opened FROM school.op_cases WHERE tenant_id = $3 AND visit_date >= $1 AND visit_date <= $2 GROUP BY visit_date::date) op ON op.d = gs.day::date \
         LEFT JOIN (SELECT closed_at::date as d, count(*) as closed FROM school.op_cases WHERE tenant_id = $3 AND closed_at IS NOT NULL AND closed_at::date >= $1 AND closed_at::date <= $2 GROUP BY closed_at::date) opc ON opc.d = gs.day::date \
         LEFT JOIN (SELECT assessment_date::date as d, count(*) as done FROM school.health_assessments WHERE tenant_id = $3 AND status = 'published' AND assessment_date >= $1 AND assessment_date <= $2 GROUP BY assessment_date::date) a ON a.d = gs.day::date \
         LEFT JOIN (SELECT visit_date::date as d, count(*) as cnt FROM school.op_cases WHERE tenant_id = $3 AND status = 'referred' AND visit_date >= $1 AND visit_date <= $2 GROUP BY visit_date::date) r ON r.d = gs.day::date \
         ORDER BY gs.day",
    )
    .bind(from)
    .bind(to)
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

// ------------------------------------------------------------ health camps

async fn get_health_camps_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ReportFilter>,
) -> ApiResult<Json<ApiResponse<Vec<HealthCampRow>>>> {
    require(&user, "school.health_camps.view")?;

    let rows: Vec<HealthCampRow> = sqlx::query_as(
        "SELECT hc.id as camp_id, hc.name as camp_name, hc.code as camp_code, hc.camp_date, \
         COALESCE(p.total, 0) as total_participants, \
         COALESCE(p.screened, 0) as screened, \
         COALESCE(p.referred, 0) as referred, \
         hc.status \
         FROM school.health_camps hc \
         LEFT JOIN ( \
           SELECT camp_id, count(*) as total, \
                  count(*) FILTER (WHERE status = 'screened') as screened, \
                  count(*) FILTER (WHERE status = 'referred') as referred \
           FROM school.health_camp_participants WHERE tenant_id = $1 GROUP BY camp_id \
         ) p ON p.camp_id = hc.id \
         WHERE hc.tenant_id = $1 AND ($2::uuid IS NULL OR hc.institution_id = $2) \
         ORDER BY hc.camp_date DESC",
    )
    .bind(user.tenant_id())
    .bind(params.institution_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

// ---------------------------------------------------------------- medicines

async fn get_medicines_report(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ReportFilter>,
) -> ApiResult<Json<ApiResponse<Vec<MedicineRow>>>> {
    require(&user, "school.medicines.view")?;

    // from/to bound the expiry window that drives `expiring_soon`
    // (default: today .. today + 30 days).
    let rows: Vec<MedicineRow> = sqlx::query_as(
        "SELECT m.id as medicine_id, m.name as medicine_name, mc.name as category, \
         COALESCE(sb.total_qty, 0) as total_stock, \
         m.min_stock_threshold as min_threshold, \
         (COALESCE(sb.total_qty, 0) <= m.min_stock_threshold) as is_low_stock, \
         (EXISTS (SELECT 1 FROM school.medicine_batches b WHERE b.medicine_id = m.id AND b.tenant_id = m.tenant_id AND b.expiry_date BETWEEN COALESCE($2::date, CURRENT_DATE) AND COALESCE($3::date, CURRENT_DATE + interval '30 days') AND b.is_active = true)) as expiring_soon \
         FROM school.medicines m \
         LEFT JOIN school.medicine_categories mc ON mc.id = m.category_id AND mc.tenant_id = m.tenant_id \
         LEFT JOIN (SELECT medicine_id, sum(quantity) as total_qty FROM school.stock_balances WHERE tenant_id = $1 GROUP BY medicine_id) sb ON sb.medicine_id = m.id \
         WHERE m.tenant_id = $1 AND m.is_active = true \
         ORDER BY m.name",
    )
    .bind(user.tenant_id())
    .bind(params.from)
    .bind(params.to)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

// ---------------------------------------------------------------- exports

async fn list_exports(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ExportJob>>>> {
    require(&user, "school.reports.export")?;
    let rows: Vec<ExportJob> = sqlx::query_as(
        "SELECT id, tenant_id, report_type, status, created_at, completed_at, download_url FROM school.report_exports WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_export(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateExportJob>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ExportJob>>)> {
    require(&user, "school.reports.export")?;
    non_empty(&body.report_type, "report_type")?;
    let format = body.format.as_deref().unwrap_or("csv");

    // Validate report type
    let valid_types = [
        "dashboard",
        "institution-types",
        "health-room",
        "health-camps",
        "medicines",
    ];
    if !valid_types.contains(&body.report_type.as_str()) {
        return Err(ApiError::Validation("invalid report type".into()));
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, ExportJob>(
        r#"INSERT INTO school.report_exports
           (tenant_id, report_type, status, format, created_at)
           VALUES ($1,$2,'pending',$3,now())
           RETURNING id, tenant_id, report_type, status, created_at, completed_at, download_url"#,
    )
    .bind(user.tenant_id())
    .bind(body.report_type.trim())
    .bind(format)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "report_export",
        row.id,
        "report.export.started",
        serde_json::json!({"id": row.id, "report_type": row.report_type}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.report.exported",
        "report_export",
        Some(row.id),
        serde_json::json!({"report_type": row.report_type}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn get_export(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ExportJob>>> {
    require(&user, "school.reports.export")?;
    let row = sqlx::query_as::<_, ExportJob>(
        "SELECT id, tenant_id, report_type, status, created_at, completed_at, download_url FROM school.report_exports WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------------------- helper tables

// Note: school.report_exports table is created by a migration. See 0064_school_reporting.sql

/// Pass-through proxy for the pre-existing organization report builder
/// endpoints (presets, execute, saved reports) so they keep working after the
/// `reports` gateway route was retargeted to school-reporting.
/// Requires an authenticated caller (the downstream service re-verifies the
/// JWT and enforces permissions); never forwards the internal service token.
async fn proxy_reports(
    _user: AuthUser,
    Extension(state): Extension<Arc<AppState>>,
    req: Request,
) -> Result<axum::response::Response, (StatusCode, &'static str)> {
    let path = req.uri().path().to_string();
    let query = req
        .uri()
        .query()
        .map(|q| format!("?{}", q))
        .unwrap_or_default();
    let url = format!("{}{}{}", state.org_url, path, query);

    let (parts, body) = req.into_parts();
    let bytes = match to_bytes(body, 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return Err((StatusCode::PAYLOAD_TOO_LARGE, "payload too large")),
    };

    let mut outgoing = state
        .http
        .request(parts.method, &url)
        .header("content-type", "application/json");

    for (name, value) in parts.headers.iter() {
        // The internal service token authenticates service-to-service calls;
        // it must never be relayed from a browser-facing proxy.
        if matches!(
            name.as_str(),
            "host" | "content-length" | "connection" | "x-internal-token"
        ) {
            continue;
        }
        outgoing = outgoing.header(name.clone(), value.clone());
    }

    let response = outgoing
        .body(bytes.to_vec())
        .send()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "bad gateway"))?;

    let status = response.status();
    let mut builder = axum::response::Response::builder().status(status);
    if let Some(headers) = builder.headers_mut() {
        for (name, value) in response.headers() {
            if matches!(name.as_str(), "content-length" | "transfer-encoding") {
                continue;
            }
            let _ = headers.insert(name.clone(), value.clone());
        }
    }
    let body_bytes = response
        .bytes()
        .await
        .map_err(|_| (StatusCode::BAD_GATEWAY, "bad gateway"))?;
    builder.body(Body::from(body_bytes)).map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "invalid upstream response",
        )
    })
}

// ---------------------------------------------------------------------- router

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let _ = internal_token;

    Router::new()
        .route("/healthz", get(healthz))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/school-reporting/openapi.json",
            get(crate::openapi::serve),
        )
        // Pre-existing organization report builder endpoints (pass-through proxies)
        .route("/api/v1/reports/presets", get(proxy_reports))
        .route("/api/v1/reports/execute", post(proxy_reports))
        .route("/api/v1/reports", get(proxy_reports).post(proxy_reports))
        .route("/api/v1/reports/{id}/execute", post(proxy_reports))
        // School Health reports
        .route("/api/v1/reports/dashboard", get(get_dashboard))
        .route(
            "/api/v1/reports/institution-types",
            get(get_institution_overview),
        )
        .route("/api/v1/reports/health-room", get(get_health_room_report))
        .route("/api/v1/reports/health-camps", get(get_health_camps_report))
        .route("/api/v1/reports/medicines", get(get_medicines_report))
        // Exports
        .route(
            "/api/v1/reports/exports",
            get(list_exports).post(create_export),
        )
        .route("/api/v1/reports/exports/{id}", get(get_export))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(axum::extract::Extension(db))
        .layer(axum::extract::Extension(jwt))
}

async fn healthz() -> StatusCode {
    StatusCode::OK
}

async fn readyz(Extension(db): Extension<Db>) -> StatusCode {
    if hrms_database::health(&db).await {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn metrics(Extension(db): Extension<Db>) -> String {
    let size = db.size();
    let idle = db.num_idle();
    format!(
        "# TYPE hrms_db_pool_connections gauge\nhrms_db_pool_connections {size}\n# TYPE hrms_db_pool_idle gauge\nhrms_db_pool_idle {idle}\n"
    )
}
