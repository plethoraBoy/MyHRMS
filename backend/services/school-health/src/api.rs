use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, NaiveTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

// ------------------------------------------------------------------ models

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct HealthCamp {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub institution_id: Uuid,
    pub name: String,
    pub code: String,
    pub camp_date: NaiveDate,
    pub start_time: Option<NaiveTime>,
    pub end_time: Option<NaiveTime>,
    pub location: Option<String>,
    pub status: String,
    pub academic_year_id: Option<Uuid>,
    pub class_id: Option<Uuid>,
    pub section_id: Option<Uuid>,
    pub created_by: Uuid,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateHealthCamp {
    pub institution_id: Uuid,
    pub name: String,
    pub code: String,
    pub camp_date: NaiveDate,
    #[serde(default)]
    pub start_time: Option<String>,
    #[serde(default)]
    pub end_time: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub academic_year_id: Option<Uuid>,
    #[serde(default)]
    pub class_id: Option<Uuid>,
    #[serde(default)]
    pub section_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct UpdateHealthCamp {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub camp_date: Option<NaiveDate>,
    #[serde(default)]
    pub start_time: Option<String>,
    #[serde(default)]
    pub end_time: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct CampParticipant {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub camp_id: Uuid,
    pub student_id_ref: Uuid,
    pub status: String,
    pub screened_at: Option<DateTime<Utc>>,
    pub screened_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct AddCampStudents {
    pub student_ids: Vec<Uuid>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct AssessmentType {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub code: String,
    pub description: Option<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateAssessmentType {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct AssessmentTemplate {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub assessment_type_id: Uuid,
    pub name: String,
    pub version: i32,
    pub is_active: bool,
    pub fields_schema: serde_json::Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateAssessmentTemplate {
    pub assessment_type_id: Uuid,
    pub name: String,
    #[serde(default)]
    pub version: Option<i32>,
    #[serde(default)]
    pub fields_schema: Option<serde_json::Value>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct HealthAssessment {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub student_id_ref: Uuid,
    pub template_id: Uuid,
    pub template_version: i32,
    pub assessment_date: NaiveDate,
    pub assessor_id: Uuid,
    pub assessor_name: String,
    pub status: String,
    pub results: serde_json::Value,
    pub observations: Option<String>,
    pub referral: Option<String>,
    pub follow_up_required: bool,
    pub follow_up_date: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub published_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateHealthAssessment {
    pub student_id_ref: Uuid,
    pub template_id: Uuid,
    pub template_version: i32,
    #[serde(default)]
    pub assessment_date: Option<NaiveDate>,
    pub assessor_name: String,
    #[serde(default)]
    pub results: Option<serde_json::Value>,
    #[serde(default)]
    pub observations: Option<String>,
    #[serde(default)]
    pub referral: Option<String>,
    #[serde(default)]
    pub follow_up_required: Option<bool>,
    #[serde(default)]
    pub follow_up_date: Option<NaiveDate>,
}

#[derive(Deserialize)]
pub struct UpdateHealthAssessment {
    #[serde(default)]
    pub results: Option<serde_json::Value>,
    #[serde(default)]
    pub observations: Option<String>,
    #[serde(default)]
    pub referral: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub follow_up_required: Option<bool>,
    #[serde(default)]
    pub follow_up_date: Option<NaiveDate>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct StudentHealthRecord {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub student_id_ref: Uuid,
    pub last_assessment_id: Option<Uuid>,
    pub last_assessment_date: Option<NaiveDate>,
    pub overall_status: Option<String>,
    pub height_cm: Option<rust_decimal::Decimal>,
    pub weight_kg: Option<rust_decimal::Decimal>,
    pub bmi: Option<rust_decimal::Decimal>,
    pub vision_status: Option<String>,
    pub dental_status: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct OPCase {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub case_number: String,
    pub student_id_ref: Uuid,
    pub institution_id: Option<Uuid>,
    pub visit_date: NaiveDate,
    pub visit_time: Option<NaiveTime>,
    pub status: String,
    pub priority: String,
    pub complaint_id: Option<Uuid>,
    pub symptoms: Option<String>,
    pub observations: Option<String>,
    pub diagnosis: Option<String>,
    pub treatment: Option<String>,
    pub medication_issued: bool,
    pub referred_to: Option<String>,
    pub follow_up_date: Option<NaiveDate>,
    pub closed_at: Option<DateTime<Utc>>,
    pub closed_by: Option<Uuid>,
    pub created_by: Uuid,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateOPCase {
    pub case_number: String,
    pub student_id_ref: Uuid,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub visit_date: Option<NaiveDate>,
    #[serde(default)]
    pub visit_time: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub complaint_id: Option<Uuid>,
    #[serde(default)]
    pub symptoms: Option<String>,
    #[serde(default)]
    pub observations: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateOPCase {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub complaint_id: Option<Uuid>,
    #[serde(default)]
    pub symptoms: Option<String>,
    #[serde(default)]
    pub observations: Option<String>,
    #[serde(default)]
    pub diagnosis: Option<String>,
    #[serde(default)]
    pub treatment: Option<String>,
    #[serde(default)]
    pub medication_issued: Option<bool>,
    #[serde(default)]
    pub referred_to: Option<String>,
    #[serde(default)]
    pub follow_up_date: Option<NaiveDate>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct ComplaintCategory {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub code: String,
    pub description: Option<String>,
    pub is_active: bool,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateComplaintCategory {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub sort_order: Option<i32>,
}

#[derive(Deserialize)]
pub struct UpdateComplaintCategory {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub is_primary_active: Option<bool>,
    #[serde(default)]
    pub sort_order: Option<i32>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct HealthFollowup {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub student_id_ref: Uuid,
    pub op_case_id: Option<Uuid>,
    pub assessment_id: Option<Uuid>,
    pub follow_up_date: NaiveDate,
    pub status: String,
    pub notes: Option<String>,
    pub created_by: Uuid,
    pub created_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateHealthFollowup {
    pub student_id_ref: Uuid,
    #[serde(default)]
    pub op_case_id: Option<Uuid>,
    #[serde(default)]
    pub assessment_id: Option<Uuid>,
    pub follow_up_date: NaiveDate,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Serialize)]
pub struct Paginated<T> {
    pub data: Vec<T>,
    pub meta: serde_json::Value,
}

// ----------------------------------------------------------------- helpers

/// Accept "HH:MM" and "HH:MM:SS" (the web sends both) for Postgres `time` columns.
fn parse_time(value: &Option<String>, field: &str) -> ApiResult<Option<NaiveTime>> {
    let Some(raw) = value.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    for fmt in ["%H:%M:%S%.f", "%H:%M:%S", "%H:%M"] {
        if let Ok(t) = NaiveTime::parse_from_str(raw, fmt) {
            return Ok(Some(t));
        }
    }
    Err(ApiError::Validation(format!(
        "{field} must be HH:MM or HH:MM:SS"
    )))
}

fn paginated<T>(data: Vec<T>, total: i64, page: &PageRequest) -> Paginated<T> {
    Paginated {
        data,
        meta: serde_json::json!({
            "total": total,
            "page": page.page,
            "per_page": page.per_page,
        }),
    }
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

// ------------------------------------------------------- health camp handlers

async fn list_health_camps(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListHealthCamps>,
) -> ApiResult<Json<ApiResponse<Paginated<HealthCamp>>>> {
    require(&user, "school.health_camps.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();

    let rows: Vec<HealthCamp> = sqlx::query_as::<_, HealthCamp>(
        r#"SELECT id, tenant_id, institution_id, name, code, camp_date, start_time, end_time, location,
                  status, academic_year_id, class_id, section_id, created_by, created_at, updated_at, completed_at
           FROM school.health_camps
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR institution_id = $3)
           ORDER BY camp_date DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.institution_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.health_camps
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR institution_id = $3)"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.institution_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

#[derive(Deserialize)]
pub struct ListHealthCamps {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
}

async fn get_health_camp(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<HealthCamp>>> {
    require(&user, "school.health_camps.view")?;
    let row = sqlx::query_as::<_, HealthCamp>(
        "SELECT id, tenant_id, institution_id, name, code, camp_date, start_time, end_time, location, status, academic_year_id, class_id, section_id, created_by, created_at, updated_at, completed_at FROM school.health_camps WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_camp.viewed",
        "health_camp",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn create_health_camp(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateHealthCamp>,
) -> ApiResult<(StatusCode, Json<ApiResponse<HealthCamp>>)> {
    require(&user, "school.health_camps.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;

    let inst_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.institutions WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.institution_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !inst_exists {
        return Err(ApiError::NotFound);
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, HealthCamp>(
        r#"INSERT INTO school.health_camps
           (tenant_id, institution_id, name, code, camp_date, start_time, end_time, location,
            academic_year_id, class_id, section_id, created_by, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),now())
           RETURNING id, tenant_id, institution_id, name, code, camp_date, start_time, end_time,
                     location, status, academic_year_id, class_id, section_id, created_by, created_at,
                     updated_at, completed_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.institution_id)
    .bind(body.name.trim())
    .bind(body.code.trim().to_uppercase())
    .bind(body.camp_date)
    .bind(parse_time(&body.start_time, "start_time")?)
    .bind(parse_time(&body.end_time, "end_time")?)
    .bind(body.location.as_deref())
    .bind(body.academic_year_id)
    .bind(body.class_id)
    .bind(body.section_id)
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "health_camp",
        row.id,
        "health.camp.created",
        serde_json::json!({"id": row.id, "name": row.name}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_camp.created",
        "health_camp",
        Some(row.id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_health_camp(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateHealthCamp>,
) -> ApiResult<Json<ApiResponse<HealthCamp>>> {
    require(&user, "school.health_camps.manage")?;
    let sql = String::from(
        "UPDATE school.health_camps SET \
         name = COALESCE($3, name), \
         code = COALESCE($4, code), \
         camp_date = COALESCE($5, camp_date), \
         start_time = COALESCE($6, start_time), \
         end_time = COALESCE($7, end_time), \
         location = COALESCE($8, location), \
         status = COALESCE($9, status), \
         completed_at = CASE WHEN COALESCE($9, status) = 'completed' THEN COALESCE(completed_at, now()) ELSE completed_at END, \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING id, tenant_id, institution_id, name, code, camp_date, start_time, end_time, \
                   location, status, academic_year_id, class_id, section_id, created_by, created_at, \
                   updated_at, completed_at",
    );

    let q = sqlx::query_as::<_, HealthCamp>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(user.tenant_id())
        .bind(body.name.as_deref().map(|s| s.trim().to_string()))
        .bind(body.code.as_deref().map(|s| s.trim().to_uppercase()))
        .bind(body.camp_date)
        .bind(parse_time(&body.start_time, "start_time")?)
        .bind(parse_time(&body.end_time, "end_time")?)
        .bind(body.location.as_deref())
        .bind(body.status.as_deref());

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_camp.updated",
        "health_camp",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn add_camp_students(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(camp_id): Path<Uuid>,
    Json(body): Json<AddCampStudents>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.health_camps.manage")?;

    // Verify camp exists
    let camp_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.health_camps WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(camp_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !camp_exists {
        return Err(ApiError::NotFound);
    }

    let mut added = 0i32;
    for student_id in &body.student_ids {
        let result = sqlx::query(
            r#"INSERT INTO school.health_camp_participants
               (tenant_id, camp_id, student_id_ref, status, created_at)
               VALUES ($1,$2,$3,'registered',now())
               ON CONFLICT (camp_id, student_id_ref) DO NOTHING"#,
        )
        .bind(user.tenant_id())
        .bind(camp_id)
        .bind(student_id)
        .execute(&db)
        .await;
        if result.is_ok() {
            added += 1;
        }
    }

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_camp.students_added",
        "health_camp",
        Some(camp_id),
        serde_json::json!({"added": added}),
    )
    .await;

    Ok(Json(ApiResponse::new(serde_json::json!({"added": added}))))
}

async fn complete_health_camp(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<HealthCamp>>> {
    require(&user, "school.health_camps.manage")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, HealthCamp>(
        r#"UPDATE school.health_camps
           SET status = 'completed', completed_at = now(), updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status <> 'completed'
           RETURNING id, tenant_id, institution_id, name, code, camp_date, start_time, end_time,
                     location, status, academic_year_id, class_id, section_id, created_by, created_at,
                     updated_at, completed_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "health_camp",
        row.id,
        "health.camp.completed",
        serde_json::json!({"id": row.id, "name": row.name}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_camp.completed",
        "health_camp",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// -------------------------------------------------------- assessment handlers

#[derive(Deserialize)]
pub struct ListAssessments {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub student_id_ref: Option<Uuid>,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub academic_year_id: Option<Uuid>,
    #[serde(default)]
    pub from: Option<NaiveDate>,
    #[serde(default)]
    pub to: Option<NaiveDate>,
}

async fn list_assessments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListAssessments>,
) -> ApiResult<Json<ApiResponse<Paginated<HealthAssessment>>>> {
    require(&user, "school.assessments.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let rows: Vec<HealthAssessment> = sqlx::query_as::<_, HealthAssessment>(
        r#"SELECT a.id, a.tenant_id, a.student_id_ref, a.template_id, a.template_version, a.assessment_date, a.assessor_id, a.assessor_name, a.status, a.results, a.observations, a.referral, a.follow_up_required, a.follow_up_date, a.created_at, a.updated_at, a.published_at
           FROM school.health_assessments a
           LEFT JOIN school.students s ON s.id = a.student_id_ref AND s.tenant_id = a.tenant_id
           WHERE a.tenant_id = $1
             AND ($2::text IS NULL OR a.status = $2)
             AND ($3::uuid IS NULL OR a.student_id_ref = $3)
             AND ($4::uuid IS NULL OR s.institution_id = $4)
             AND ($5::uuid IS NULL OR s.academic_year_id = $5)
             AND ($6::date IS NULL OR a.assessment_date >= $6)
             AND ($7::date IS NULL OR a.assessment_date <= $7)
           ORDER BY a.assessment_date DESC, a.created_at DESC LIMIT $8 OFFSET $9"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.student_id_ref)
    .bind(params.institution_id)
    .bind(params.academic_year_id)
    .bind(params.from)
    .bind(params.to)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.health_assessments a
           LEFT JOIN school.students s ON s.id = a.student_id_ref AND s.tenant_id = a.tenant_id
           WHERE a.tenant_id = $1
             AND ($2::text IS NULL OR a.status = $2)
             AND ($3::uuid IS NULL OR a.student_id_ref = $3)
             AND ($4::uuid IS NULL OR s.institution_id = $4)
             AND ($5::uuid IS NULL OR s.academic_year_id = $5)
             AND ($6::date IS NULL OR a.assessment_date >= $6)
             AND ($7::date IS NULL OR a.assessment_date <= $7)"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.student_id_ref)
    .bind(params.institution_id)
    .bind(params.academic_year_id)
    .bind(params.from)
    .bind(params.to)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn create_assessment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateHealthAssessment>,
) -> ApiResult<(StatusCode, Json<ApiResponse<HealthAssessment>>)> {
    require(&user, "school.assessments.manage")?;

    // Verify student exists
    let student_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.students WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.student_id_ref)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !student_exists {
        return Err(ApiError::NotFound);
    }

    let assessment_date = body
        .assessment_date
        .unwrap_or_else(|| chrono::Utc::now().date_naive());
    let results = body.results.unwrap_or(serde_json::json!({}));
    let status = "draft".to_string();

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, HealthAssessment>(
        r#"INSERT INTO school.health_assessments
           (tenant_id, student_id_ref, template_id, template_version, assessment_date,
            assessor_id, assessor_name, status, results, observations, referral,
            follow_up_required, follow_up_date, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now(),now())
           RETURNING id, tenant_id, student_id_ref, template_id, template_version, assessment_date,
                     assessor_id, assessor_name, status, results, observations, referral,
                     follow_up_required, follow_up_date, created_at, updated_at, published_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.student_id_ref)
    .bind(body.template_id)
    .bind(body.template_version)
    .bind(assessment_date)
    .bind(user.user_id())
    .bind(body.assessor_name.trim())
    .bind(status)
    .bind(results)
    .bind(body.observations.as_deref())
    .bind(body.referral.as_deref())
    .bind(body.follow_up_required.unwrap_or(false))
    .bind(body.follow_up_date)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    if body.follow_up_required.unwrap_or(false) {
        emit_event(
            &mut *tx,
            user.tenant_id(),
            "health_assessment",
            row.id,
            "health.followup.required",
            serde_json::json!({"id": row.id, "student_id_ref": body.student_id_ref}),
        )
        .await?;
    }

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "health_assessment",
        row.id,
        "health.assessment.completed",
        serde_json::json!({"id": row.id, "student_id_ref": body.student_id_ref}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.assessment.created",
        "health_assessment",
        Some(row.id),
        serde_json::json!({"student_id_ref": body.student_id_ref}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn get_assessment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<HealthAssessment>>> {
    require(&user, "school.assessments.view")?;
    let row = sqlx::query_as::<_, HealthAssessment>(
        "SELECT id, tenant_id, student_id_ref, template_id, template_version, assessment_date, assessor_id, assessor_name, status, results, observations, referral, follow_up_required, follow_up_date, created_at, updated_at, published_at FROM school.health_assessments WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_record.viewed",
        "health_assessment",
        Some(id),
        serde_json::json!({"student_id_ref": row.student_id_ref}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn update_assessment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateHealthAssessment>,
) -> ApiResult<Json<ApiResponse<HealthAssessment>>> {
    require(&user, "school.assessments.manage")?;

    let sql = String::from(
        "UPDATE school.health_assessments SET \
         results = COALESCE($3, results), \
         observations = COALESCE($4, observations), \
         referral = COALESCE($5, referral), \
         status = COALESCE($6, status), \
         follow_up_required = COALESCE($7, follow_up_required), \
         follow_up_date = COALESCE($8, follow_up_date), \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING id, tenant_id, student_id_ref, template_id, template_version, assessment_date, \
                   assessor_id, assessor_name, status, results, observations, referral, \
                   follow_up_required, follow_up_date, created_at, updated_at, published_at",
    );

    let q = sqlx::query_as::<_, HealthAssessment>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(user.tenant_id())
        .bind(body.results)
        .bind(body.observations.as_deref())
        .bind(body.referral.as_deref())
        .bind(body.status.as_deref())
        .bind(body.follow_up_required)
        .bind(body.follow_up_date);

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.assessment.updated",
        "health_assessment",
        Some(id),
        serde_json::json!({"student_id_ref": row.student_id_ref}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn publish_assessment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<HealthAssessment>>> {
    require(&user, "school.assessments.manage")?;
    let row = sqlx::query_as::<_, HealthAssessment>(
        r#"UPDATE school.health_assessments
           SET status = 'published', published_at = now(), updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status <> 'published'
           RETURNING id, tenant_id, student_id_ref, template_id, template_version, assessment_date,
                     assessor_id, assessor_name, status, results, observations, referral,
                     follow_up_required, follow_up_date, created_at, updated_at, published_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.assessment.published",
        "health_assessment",
        Some(id),
        serde_json::json!({"student_id_ref": row.student_id_ref}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn list_student_assessments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(student_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<HealthAssessment>>>> {
    require(&user, "school.health_records.view")?;
    let rows: Vec<HealthAssessment> = sqlx::query_as(
        "SELECT id, tenant_id, student_id_ref, template_id, template_version, assessment_date, assessor_id, assessor_name, status, results, observations, referral, follow_up_required, follow_up_date, created_at, updated_at, published_at FROM school.health_assessments WHERE student_id_ref = $1 AND tenant_id = $2 ORDER BY assessment_date DESC",
    )
    .bind(student_id)
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn get_student_health_record(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(student_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<StudentHealthRecord>>> {
    require(&user, "school.health_records.view")?;
    let row = sqlx::query_as::<_, StudentHealthRecord>(
        "SELECT id, tenant_id, student_id_ref, last_assessment_id, last_assessment_date, overall_status, height_cm, weight_kg, bmi, vision_status, dental_status, updated_at FROM school.student_health_records WHERE student_id_ref = $1 AND tenant_id = $2",
    )
    .bind(student_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;

    let record = match row {
        Some(r) => r,
        None => {
            // Return empty record skeleton
            StudentHealthRecord {
                id: Uuid::new_v4(),
                tenant_id: user.tenant_id(),
                student_id_ref: student_id,
                last_assessment_id: None,
                last_assessment_date: None,
                overall_status: None,
                height_cm: None,
                weight_kg: None,
                bmi: None,
                vision_status: None,
                dental_status: None,
                updated_at: chrono::Utc::now(),
            }
        }
    };

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.health_record.viewed",
        "student_health_record",
        Some(student_id),
        serde_json::json!({}),
    )
    .await;

    Ok(Json(ApiResponse::new(record)))
}

// ------------------------------------------- assessment types & templates

#[derive(Deserialize)]
pub struct ListAssessmentTemplates {
    #[serde(default)]
    pub assessment_type_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct UpdateAssessmentTemplate {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub fields_schema: Option<serde_json::Value>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

/// Tenant databases are migrated before the tenant identity row is seeded,
/// so the migration-time default-template seed can no-op for new tenants.
/// Seed lazily (idempotent) the first time a tenant reads its types.
async fn ensure_default_assessment_types(db: &Db, tenant_id: Uuid) {
    let count: i64 = match sqlx::query_scalar(
        "SELECT count(*) FROM school.health_assessment_types WHERE tenant_id = $1",
    )
    .bind(tenant_id)
    .fetch_one(db)
    .await
    {
        Ok(c) => c,
        Err(_) => return,
    };
    if count > 0 {
        return;
    }
    let _ = sqlx::query(
        r#"INSERT INTO school.health_assessment_types (tenant_id, name, code, description)
           VALUES
             ($1, 'General Health', 'general', 'Height, weight, BMI and general observations'),
             ($1, 'Vision Screening', 'vision', 'Visual acuity and follow-up'),
             ($1, 'Dental Screening', 'dental', 'Oral health screening'),
             ($1, 'Physical Health', 'physical', 'Physical fitness and posture'),
             ($1, 'Emotional Wellness', 'emotional', 'Emotional wellness screening'),
             ($1, 'Social Wellness', 'social', 'Social wellness screening')
           ON CONFLICT (tenant_id, code) DO NOTHING"#,
    )
    .bind(tenant_id)
    .execute(db)
    .await;
    let _ = sqlx::query(
        r#"INSERT INTO school.health_assessment_templates (tenant_id, assessment_type_id, name, version, fields_schema)
           SELECT ty.tenant_id, ty.id, ty.name || ' Template', 1, f.schema::jsonb
           FROM school.health_assessment_types ty
           JOIN (VALUES
             ('general', '[{"key":"height_cm","label":"Height (cm)","type":"number","required":false},{"key":"weight_kg","label":"Weight (kg)","type":"number","required":false},{"key":"bmi","label":"BMI","type":"number","required":false},{"key":"general_observations","label":"General observations","type":"text","required":false}]'),
             ('vision', '[{"key":"right_eye","label":"Right eye","type":"text","required":false},{"key":"left_eye","label":"Left eye","type":"text","required":false},{"key":"vision_status","label":"Vision status","type":"select","options":["normal","needs_attention","referred"],"required":true}]'),
             ('dental', '[{"key":"dental_status","label":"Dental status","type":"select","options":["healthy","needs_attention","referred"],"required":true},{"key":"dental_observations","label":"Dental observations","type":"text","required":false}]'),
             ('physical', '[{"key":"posture","label":"Posture","type":"text","required":false},{"key":"physical_observations","label":"Physical observations","type":"text","required":false}]'),
             ('emotional', '[{"key":"emotional_status","label":"Emotional status","type":"select","options":["stable","needs_attention","referred"],"required":true},{"key":"emotional_observations","label":"Emotional observations","type":"text","required":false}]'),
             ('social', '[{"key":"social_status","label":"Social status","type":"select","options":["stable","needs_attention","referred"],"required":true},{"key":"social_observations","label":"Social observations","type":"text","required":false}]')
           ) AS f(code, schema) ON f.code = ty.code
           WHERE ty.tenant_id = $1
             AND NOT EXISTS (SELECT 1 FROM school.health_assessment_templates t WHERE t.tenant_id = $1 AND t.assessment_type_id = ty.id)"#,
    )
    .bind(tenant_id)
    .execute(db)
    .await;
    let _ = sqlx::query(
        r#"INSERT INTO school.health_assessment_template_versions (tenant_id, template_id, version, fields_schema)
           SELECT t.tenant_id, t.id, t.version, t.fields_schema
           FROM school.health_assessment_templates t
           WHERE t.tenant_id = $1
           ON CONFLICT (template_id, version) DO NOTHING"#,
    )
    .bind(tenant_id)
    .execute(db)
    .await;
}

async fn list_assessment_types(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<AssessmentType>>>> {
    require(&user, "school.assessments.view")?;
    ensure_default_assessment_types(&db, user.tenant_id()).await;
    let rows: Vec<AssessmentType> = sqlx::query_as(
        "SELECT id, tenant_id, name, code, description, is_active, created_at FROM school.health_assessment_types WHERE tenant_id = $1 ORDER BY name",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_assessment_type(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateAssessmentType>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AssessmentType>>)> {
    require(&user, "school.assessments.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;
    let row = sqlx::query_as::<_, AssessmentType>(
        r#"INSERT INTO school.health_assessment_types (tenant_id, name, code, description, is_active, created_at)
           VALUES ($1,$2,$3,$4,true,now())
           RETURNING id, tenant_id, name, code, description, is_active, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.name.trim())
    .bind(body.code.trim().to_uppercase())
    .bind(body.description.as_deref())
    .fetch_one(&db)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("an assessment type with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;
    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.assessment_type.created",
        "assessment_type",
        Some(row.id),
        serde_json::json!({"name": row.name, "code": row.code}),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn list_assessment_templates(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListAssessmentTemplates>,
) -> ApiResult<Json<ApiResponse<Vec<AssessmentTemplate>>>> {
    require(&user, "school.assessments.view")?;
    ensure_default_assessment_types(&db, user.tenant_id()).await;
    let rows: Vec<AssessmentTemplate> = sqlx::query_as(
        r#"SELECT id, tenant_id, assessment_type_id, name, version, is_active, fields_schema, created_at, updated_at
           FROM school.health_assessment_templates
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR assessment_type_id = $2)
           ORDER BY name"#,
    )
    .bind(user.tenant_id())
    .bind(params.assessment_type_id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn create_assessment_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateAssessmentTemplate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AssessmentTemplate>>)> {
    require(&user, "school.assessments.manage")?;
    non_empty(&body.name, "name")?;
    let type_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.health_assessment_types WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.assessment_type_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    if !type_exists {
        return Err(ApiError::Validation(
            "assessment_type_id does not exist".into(),
        ));
    }
    let version = body.version.unwrap_or(1);
    if version < 1 {
        return Err(ApiError::Validation("version must be >= 1".into()));
    }
    let fields_schema = body.fields_schema.unwrap_or(serde_json::json!([]));

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, AssessmentTemplate>(
        r#"INSERT INTO school.health_assessment_templates
           (tenant_id, assessment_type_id, name, version, is_active, fields_schema, created_at, updated_at)
           VALUES ($1,$2,$3,$4,true,$5,now(),now())
           RETURNING id, tenant_id, assessment_type_id, name, version, is_active, fields_schema, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.assessment_type_id)
    .bind(body.name.trim())
    .bind(version)
    .bind(&fields_schema)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "INSERT INTO school.health_assessment_template_versions (tenant_id, template_id, version, fields_schema) VALUES ($1,$2,$3,$4)",
    )
    .bind(user.tenant_id())
    .bind(row.id)
    .bind(version)
    .bind(&fields_schema)
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.assessment_template.created",
        "assessment_template",
        Some(row.id),
        serde_json::json!({"name": row.name, "version": row.version}),
    )
    .await;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_assessment_template(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateAssessmentTemplate>,
) -> ApiResult<Json<ApiResponse<AssessmentTemplate>>> {
    require(&user, "school.assessments.manage")?;
    let existing: AssessmentTemplate = sqlx::query_as(
        "SELECT id, tenant_id, assessment_type_id, name, version, is_active, fields_schema, created_at, updated_at FROM school.health_assessment_templates WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    // A schema change mints a new version; old versions stay queryable and
    // assessments keep recording the version they were taken on.
    let new_version = if body.fields_schema.is_some() {
        existing.version + 1
    } else {
        existing.version
    };

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, AssessmentTemplate>(
        r#"UPDATE school.health_assessment_templates SET
             name = COALESCE($3, name),
             is_active = COALESCE($4, is_active),
             fields_schema = COALESCE($5, fields_schema),
             version = $6,
             updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, assessment_type_id, name, version, is_active, fields_schema, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(body.name.as_deref().map(|s| s.trim().to_string()))
    .bind(body.is_active)
    .bind(body.fields_schema.clone())
    .bind(new_version)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    if let Some(schema) = &body.fields_schema {
        sqlx::query(
            "INSERT INTO school.health_assessment_template_versions (tenant_id, template_id, version, fields_schema) VALUES ($1,$2,$3,$4)",
        )
        .bind(user.tenant_id())
        .bind(id)
        .bind(new_version)
        .bind(schema)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.assessment_template.updated",
        "assessment_template",
        Some(id),
        serde_json::json!({"name": row.name, "version": row.version}),
    )
    .await;
    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------------ OP case handlers

#[derive(Deserialize)]
pub struct ListOPCases {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub complaint_id: Option<Uuid>,
    #[serde(default)]
    pub from: Option<NaiveDate>,
    #[serde(default)]
    pub to: Option<NaiveDate>,
    #[serde(default)]
    pub search: Option<String>,
}

async fn list_op_cases(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListOPCases>,
) -> ApiResult<Json<ApiResponse<Paginated<OPCase>>>> {
    require(&user, "school.op_cases.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));
    let rows: Vec<OPCase> = sqlx::query_as::<_, OPCase>(
        r#"SELECT id, tenant_id, case_number, student_id_ref, institution_id, visit_date, visit_time, status, priority, complaint_id, symptoms, observations, diagnosis, treatment, medication_issued, referred_to, follow_up_date, closed_at, closed_by, created_by, created_at, updated_at
           FROM school.op_cases
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR institution_id = $3)
             AND ($4::uuid IS NULL OR complaint_id = $4)
             AND ($5::date IS NULL OR visit_date::date >= $5)
             AND ($6::date IS NULL OR visit_date::date <= $6)
             AND ($7::text IS NULL OR case_number ILIKE $7 OR symptoms ILIKE $7 OR treatment ILIKE $7)
           ORDER BY visit_date DESC, visit_time DESC NULLS LAST, created_at DESC LIMIT $8 OFFSET $9"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.institution_id)
    .bind(params.complaint_id)
    .bind(params.from)
    .bind(params.to)
    .bind(&search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.op_cases
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR institution_id = $3)
             AND ($4::uuid IS NULL OR complaint_id = $4)
             AND ($5::date IS NULL OR visit_date::date >= $5)
             AND ($6::date IS NULL OR visit_date::date <= $6)
             AND ($7::text IS NULL OR case_number ILIKE $7 OR symptoms ILIKE $7 OR treatment ILIKE $7)"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.institution_id)
    .bind(params.complaint_id)
    .bind(params.from)
    .bind(params.to)
    .bind(&search)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn create_op_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateOPCase>,
) -> ApiResult<(StatusCode, Json<ApiResponse<OPCase>>)> {
    require(&user, "school.op_cases.manage")?;
    non_empty(&body.case_number, "case_number")?;

    let visit_date = body
        .visit_date
        .unwrap_or_else(|| chrono::Utc::now().date_naive());
    let priority = body.priority.unwrap_or("normal".to_string());

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, OPCase>(
        r#"INSERT INTO school.op_cases
           (tenant_id, case_number, student_id_ref, institution_id, visit_date, visit_time,
            status, priority, complaint_id, symptoms, observations, created_by, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$8,$9,$10,$11,now(),now())
           RETURNING id, tenant_id, case_number, student_id_ref, institution_id, visit_date,
                     visit_time, status, priority, complaint_id, symptoms, observations, diagnosis,
                     treatment, medication_issued, referred_to, follow_up_date, closed_at, closed_by,
                     created_by, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.case_number.trim())
    .bind(body.student_id_ref)
    .bind(body.institution_id)
    .bind(visit_date)
    .bind(parse_time(&body.visit_time, "visit_time")?)
    .bind(priority)
    .bind(body.complaint_id)
    .bind(body.symptoms.as_deref())
    .bind(body.observations.as_deref())
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    emit_event(
        &mut *tx, user.tenant_id(), "op_case", row.id, "op_case.created",
        serde_json::json!({"id": row.id, "case_number": row.case_number, "student_id_ref": row.student_id_ref}),
    ).await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.op_case.created",
        "op_case",
        Some(row.id),
        serde_json::json!({"case_number": row.case_number}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn get_op_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<OPCase>>> {
    require(&user, "school.op_cases.view")?;
    let row = sqlx::query_as::<_, OPCase>(
        "SELECT id, tenant_id, case_number, student_id_ref, institution_id, visit_date, visit_time, status, priority, complaint_id, symptoms, observations, diagnosis, treatment, medication_issued, referred_to, follow_up_date, closed_at, closed_by, created_by, created_at, updated_at FROM school.op_cases WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.op_case.viewed",
        "op_case",
        Some(id),
        serde_json::json!({"case_number": row.case_number}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn update_op_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateOPCase>,
) -> ApiResult<Json<ApiResponse<OPCase>>> {
    require(&user, "school.op_cases.manage")?;

    let sql = String::from(
        "UPDATE school.op_cases SET \
         status = COALESCE($3, status), \
         priority = COALESCE($4, priority), \
         complaint_id = COALESCE($5, complaint_id), \
         symptoms = COALESCE($6, symptoms), \
         observations = COALESCE($7, observations), \
         diagnosis = COALESCE($8, diagnosis), \
         treatment = COALESCE($9, treatment), \
         medication_issued = COALESCE($10, medication_issued), \
         referred_to = COALESCE($11, referred_to), \
         follow_up_date = COALESCE($12, follow_up_date), \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING id, tenant_id, case_number, student_id_ref, institution_id, visit_date, \
                   visit_time, status, priority, complaint_id, symptoms, observations, diagnosis, \
                   treatment, medication_issued, referred_to, follow_up_date, closed_at, closed_by, \
                   created_by, created_at, updated_at",
    );

    let q = sqlx::query_as::<_, OPCase>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(user.tenant_id())
        .bind(body.status.as_deref())
        .bind(body.priority.as_deref())
        .bind(body.complaint_id)
        .bind(body.symptoms.as_deref())
        .bind(body.observations.as_deref())
        .bind(body.diagnosis.as_deref())
        .bind(body.treatment.as_deref())
        .bind(body.medication_issued)
        .bind(body.referred_to.as_deref())
        .bind(body.follow_up_date);

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.op_case.updated",
        "op_case",
        Some(id),
        serde_json::json!({"case_number": row.case_number}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn close_op_case(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<OPCase>>> {
    require(&user, "school.op_cases.manage")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, OPCase>(
        r#"UPDATE school.op_cases
           SET status = 'closed', closed_at = now(), closed_by = $3, updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status <> 'closed'
           RETURNING id, tenant_id, case_number, student_id_ref, institution_id, visit_date,
                     visit_time, status, priority, complaint_id, symptoms, observations, diagnosis,
                     treatment, medication_issued, referred_to, follow_up_date, closed_at, closed_by,
                     created_by, created_at, updated_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(user.user_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "op_case",
        row.id,
        "op_case.closed",
        serde_json::json!({"id": row.id, "case_number": row.case_number}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.op_case.closed",
        "op_case",
        Some(id),
        serde_json::json!({"case_number": row.case_number}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------- complaint category handlers

#[derive(Deserialize)]
pub struct ListComplaints {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub search: Option<String>,
}

async fn list_complaints(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListComplaints>,
) -> ApiResult<Json<ApiResponse<Paginated<ComplaintCategory>>>> {
    require(&user, "school.complaints.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));
    let rows: Vec<ComplaintCategory> = sqlx::query_as::<_, ComplaintCategory>(
        r#"SELECT id, tenant_id, name, code, description, is_active, sort_order, created_at, updated_at
           FROM school.complaint_categories
           WHERE tenant_id = $1 AND ($2::text IS NULL OR name ILIKE $2 OR code ILIKE $2)
           ORDER BY sort_order, name LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(&search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.complaint_categories
           WHERE tenant_id = $1 AND ($2::text IS NULL OR name ILIKE $2 OR code ILIKE $2)"#,
    )
    .bind(user.tenant_id())
    .bind(&search)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn create_complaint(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateComplaintCategory>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ComplaintCategory>>)> {
    require(&user, "school.complaints.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;
    let sort_order = body.sort_order.unwrap_or(0);

    let row = sqlx::query_as::<_, ComplaintCategory>(
        r#"INSERT INTO school.complaint_categories
           (tenant_id, name, code, description, is_active, sort_order, created_at, updated_at)
           VALUES ($1,$2,$3,$4,true,$5,now(),now())
           RETURNING id, tenant_id, name, code, description, is_active, sort_order, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.name.trim())
    .bind(body.code.trim().to_uppercase())
    .bind(body.description.as_deref())
    .bind(sort_order)
    .fetch_one(&db)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a complaint category with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.complaint.created",
        "complaint_category",
        Some(row.id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_complaint(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateComplaintCategory>,
) -> ApiResult<Json<ApiResponse<ComplaintCategory>>> {
    require(&user, "school.complaints.manage")?;

    let sql = String::from(
        "UPDATE school.complaint_categories SET \
         name = COALESCE($3, name), \
         code = COALESCE($4, code), \
         description = COALESCE($5, description), \
         is_active = COALESCE($6, is_active), \
         sort_order = COALESCE($7, sort_order), \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 \
         RETURNING id, tenant_id, name, code, description, is_active, sort_order, created_at, updated_at",
    );

    let q = sqlx::query_as::<_, ComplaintCategory>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(user.tenant_id())
        .bind(body.name.as_deref().map(|s| s.trim().to_string()))
        .bind(body.code.as_deref().map(|s| s.trim().to_uppercase()))
        .bind(body.description.as_deref())
        .bind(body.is_primary_active)
        .bind(body.sort_order);

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------------ follow-up handlers

async fn list_followups(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<HealthFollowup>>>> {
    require(&user, "school.op_cases.view")?;
    let rows: Vec<HealthFollowup> = sqlx::query_as(
        "SELECT id, tenant_id, student_id_ref, op_case_id, assessment_id, follow_up_date, status, notes, created_by, created_at, completed_at FROM school.health_followups WHERE tenant_id = $1 ORDER BY follow_up_date",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_followup(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateHealthFollowup>,
) -> ApiResult<(StatusCode, Json<ApiResponse<HealthFollowup>>)> {
    require(&user, "school.op_cases.manage")?;
    non_empty(&body.student_id_ref.to_string(), "student_id_ref")?;

    let row = sqlx::query_as::<_, HealthFollowup>(
        r#"INSERT INTO school.health_followups
           (tenant_id, student_id_ref, op_case_id, assessment_id, follow_up_date, status, notes, created_by, created_at)
           VALUES ($1,$2,$3,$4,$5,'pending',$6,$7,now())
           RETURNING id, tenant_id, student_id_ref, op_case_id, assessment_id, follow_up_date, status, notes, created_by, created_at, completed_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.student_id_ref)
    .bind(body.op_case_id)
    .bind(body.assessment_id)
    .bind(body.follow_up_date)
    .bind(body.notes.as_deref())
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.followup.created",
        "health_followup",
        Some(row.id),
        serde_json::json!({"student_id_ref": body.student_id_ref}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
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
            "/api/v1/school-health/openapi.json",
            get(crate::openapi::serve),
        )
        // Health camps
        .route(
            "/api/v1/health/camps",
            get(list_health_camps).post(create_health_camp),
        )
        .route(
            "/api/v1/health/camps/{id}",
            get(get_health_camp).patch(update_health_camp),
        )
        .route(
            "/api/v1/health/camps/{id}/students",
            post(add_camp_students),
        )
        .route(
            "/api/v1/health/camps/{id}/complete",
            post(complete_health_camp),
        )
        // Assessments
        .route(
            "/api/v1/health/assessments",
            get(list_assessments).post(create_assessment),
        )
        .route(
            "/api/v1/health/assessments/{id}",
            get(get_assessment).patch(update_assessment),
        )
        .route(
            "/api/v1/health/assessments/{id}/publish",
            post(publish_assessment),
        )
        // Assessment types & templates
        .route(
            "/api/v1/health/assessment-types",
            get(list_assessment_types).post(create_assessment_type),
        )
        .route(
            "/api/v1/health/assessment-templates",
            get(list_assessment_templates).post(create_assessment_template),
        )
        .route(
            "/api/v1/health/assessment-templates/{id}",
            patch(update_assessment_template),
        )
        // Student assessments / health records. The /health/students spelling
        // is the gateway-visible one (the gateway routes by first segment);
        // the /students spelling is kept for direct service-to-service calls.
        .route(
            "/api/v1/students/{student_id}/assessments",
            get(list_student_assessments),
        )
        .route(
            "/api/v1/students/{student_id}/health-records",
            get(get_student_health_record),
        )
        .route(
            "/api/v1/health/students/{student_id}/assessments",
            get(list_student_assessments),
        )
        .route(
            "/api/v1/health/students/{student_id}/health-records",
            get(get_student_health_record),
        )
        // OP cases
        .route(
            "/api/v1/health/op-cases",
            get(list_op_cases).post(create_op_case),
        )
        .route(
            "/api/v1/health/op-cases/{id}",
            get(get_op_case).patch(update_op_case),
        )
        .route("/api/v1/health/op-cases/{id}/close", post(close_op_case))
        // Complaints
        .route(
            "/api/v1/health/complaints",
            get(list_complaints).post(create_complaint),
        )
        .route("/api/v1/health/complaints/{id}", patch(update_complaint))
        // Followups
        .route(
            "/api/v1/health/followups",
            get(list_followups).post(create_followup),
        )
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_time_accepts_hh_mm_and_hh_mm_ss() {
        let t = NaiveTime::from_hms_opt(9, 30, 0).unwrap();
        assert_eq!(
            parse_time(&Some("09:30".into()), "start_time").unwrap(),
            Some(t)
        );
        assert_eq!(
            parse_time(&Some("09:30:00".into()), "start_time").unwrap(),
            Some(t)
        );
        assert_eq!(parse_time(&None, "start_time").unwrap(), None);
        assert_eq!(parse_time(&Some("  ".into()), "start_time").unwrap(), None);
        assert!(parse_time(&Some("9am".into()), "start_time").is_err());
        assert!(parse_time(&Some("25:00".into()), "start_time").is_err());
    }
}
