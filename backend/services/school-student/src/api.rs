use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

// ------------------------------------------------------------------ models

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct Student {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub student_id: String,
    pub first_name: String,
    pub middle_name: Option<String>,
    pub last_name: String,
    pub date_of_birth: Option<NaiveDate>,
    pub gender: Option<String>,
    pub admission_date: NaiveDate,
    pub status: String,
    pub institution_id: Option<Uuid>,
    pub class_id: Option<Uuid>,
    pub section_id: Option<Uuid>,
    pub academic_year_id: Option<Uuid>,
    pub guardian_primary_name: Option<String>,
    pub guardian_primary_phone: Option<String>,
    pub guardian_primary_email: Option<String>,
    pub medical_alerts: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub archived_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateStudent {
    pub student_id: String,
    pub first_name: String,
    #[serde(default)]
    pub middle_name: Option<String>,
    pub last_name: String,
    #[serde(default)]
    pub date_of_birth: Option<NaiveDate>,
    #[serde(default)]
    pub gender: Option<String>,
    #[serde(default)]
    pub admission_date: Option<NaiveDate>,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub class_id: Option<Uuid>,
    #[serde(default)]
    pub section_id: Option<Uuid>,
    #[serde(default)]
    pub academic_year_id: Option<Uuid>,
    #[serde(default)]
    pub guardian_primary_name: Option<String>,
    #[serde(default)]
    pub guardian_primary_phone: Option<String>,
    #[serde(default)]
    pub guardian_primary_email: Option<String>,
    #[serde(default)]
    pub medical_alerts: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateStudent {
    #[serde(default)]
    pub first_name: Option<String>,
    #[serde(default)]
    pub middle_name: Option<Option<String>>,
    #[serde(default)]
    pub last_name: Option<String>,
    #[serde(default)]
    pub date_of_birth: Option<Option<NaiveDate>>,
    #[serde(default)]
    pub gender: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub institution_id: Option<Option<Uuid>>,
    #[serde(default)]
    pub class_id: Option<Option<Uuid>>,
    #[serde(default)]
    pub section_id: Option<Option<Uuid>>,
    #[serde(default)]
    pub academic_year_id: Option<Option<Uuid>>,
    #[serde(default)]
    pub guardian_primary_name: Option<String>,
    #[serde(default)]
    pub guardian_primary_phone: Option<String>,
    #[serde(default)]
    pub guardian_primary_email: Option<String>,
    #[serde(default)]
    pub medical_alerts: Option<String>,
}

#[derive(Deserialize)]
pub struct ListStudents {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub class_id: Option<Uuid>,
    #[serde(default)]
    pub section_id: Option<Uuid>,
    #[serde(default)]
    pub academic_year_id: Option<Uuid>,
    #[serde(default)]
    pub gender: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct Guardian {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub student_id_ref: Uuid,
    pub name: String,
    pub relationship: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub address: Option<String>,
    pub is_primary: bool,
    pub can_pick_up: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateGuardian {
    pub name: String,
    pub relationship: String,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
    #[serde(default)]
    pub is_primary: Option<bool>,
    #[serde(default)]
    pub can_pick_up: Option<bool>,
}

#[derive(Deserialize)]
pub struct UpdateGuardian {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub relationship: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub address: Option<String>,
    #[serde(default)]
    pub is_primary: Option<bool>,
    #[serde(default)]
    pub can_pick_up: Option<bool>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct Enrollment {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub student_id_ref: Uuid,
    pub academic_year_id: Uuid,
    pub class_id: Option<Uuid>,
    pub section_id: Option<Uuid>,
    pub enrolled_from: NaiveDate,
    pub enrolled_to: Option<NaiveDate>,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateEnrollment {
    pub academic_year_id: Uuid,
    #[serde(default)]
    pub class_id: Option<Uuid>,
    #[serde(default)]
    pub section_id: Option<Uuid>,
    pub enrolled_from: NaiveDate,
    #[serde(default)]
    pub enrolled_to: Option<NaiveDate>,
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct ImportJob {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub file_name: String,
    pub status: String,
    pub total_rows: i32,
    pub valid_rows: i32,
    pub error_rows: i32,
    pub created_by: Uuid,
    pub created_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateImportJob {
    pub file_name: String,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct ImportRow {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub import_job_id: Uuid,
    pub row_number: i32,
    pub data: serde_json::Value,
    pub is_valid: bool,
    pub errors: serde_json::Value,
    pub student_id_ref: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Serialize)]
pub struct Paginated<T> {
    pub data: Vec<T>,
    pub meta: serde_json::Value,
}

// ----------------------------------------------------------------- helpers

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

// -------------------------------------------------------- student handlers

async fn list_students(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListStudents>,
) -> ApiResult<Json<ApiResponse<Paginated<Student>>>> {
    require(&user, "school.students.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));

    let rows: Vec<Student> = sqlx::query_as::<_, Student>(
        r#"SELECT id, tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender,
                  admission_date, status, institution_id, class_id, section_id, academic_year_id,
                  guardian_primary_name, guardian_primary_phone, guardian_primary_email, medical_alerts,
                  created_at, updated_at, archived_at
           FROM school.students
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR institution_id = $3)
             AND ($4::text IS NULL OR first_name ILIKE $4 OR last_name ILIKE $4 OR student_id ILIKE $4)
             AND ($5::uuid IS NULL OR class_id = $5)
             AND ($6::uuid IS NULL OR section_id = $6)
             AND ($7::uuid IS NULL OR academic_year_id = $7)
             AND ($8::text IS NULL OR gender = $8)
           ORDER BY created_at DESC LIMIT $9 OFFSET $10"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.institution_id)
    .bind(&search)
    .bind(params.class_id)
    .bind(params.section_id)
    .bind(params.academic_year_id)
    .bind(&params.gender)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.students
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::uuid IS NULL OR institution_id = $3)
             AND ($4::text IS NULL OR first_name ILIKE $4 OR last_name ILIKE $4 OR student_id ILIKE $4)
             AND ($5::uuid IS NULL OR class_id = $5)
             AND ($6::uuid IS NULL OR section_id = $6)
             AND ($7::uuid IS NULL OR academic_year_id = $7)
             AND ($8::text IS NULL OR gender = $8)"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(params.institution_id)
    .bind(&search)
    .bind(params.class_id)
    .bind(params.section_id)
    .bind(params.academic_year_id)
    .bind(&params.gender)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.students.list",
        "student",
        None,
        serde_json::json!({"filter_status": params.status, "search": params.search}),
    )
    .await;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn get_student(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Student>>> {
    require(&user, "school.students.view")?;
    let row = sqlx::query_as::<_, Student>(
        "SELECT id, tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender, admission_date, status, institution_id, class_id, section_id, academic_year_id, guardian_primary_name, guardian_primary_phone, guardian_primary_email, medical_alerts, created_at, updated_at, archived_at FROM school.students WHERE id = $1 AND tenant_id = $2",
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
        "school.student.viewed",
        "student",
        Some(id),
        serde_json::json!({"student_id": row.student_id}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn create_student(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateStudent>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Student>>)> {
    require(&user, "school.students.create")?;
    non_empty(&body.student_id, "student_id")?;
    non_empty(&body.first_name, "first_name")?;
    non_empty(&body.last_name, "last_name")?;
    let admission_date = body
        .admission_date
        .unwrap_or_else(|| chrono::Utc::now().date_naive());

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, Student>(
        r#"INSERT INTO school.students
           (tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender, admission_date,
            institution_id, class_id, section_id, academic_year_id, guardian_primary_name,
            guardian_primary_phone, guardian_primary_email, medical_alerts, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,now(),now())
           RETURNING id, tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender,
                     admission_date, status, institution_id, class_id, section_id, academic_year_id,
                     guardian_primary_name, guardian_primary_phone, guardian_primary_email, medical_alerts,
                     created_at, updated_at, archived_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.student_id.trim())
    .bind(body.first_name.trim())
    .bind(body.middle_name.as_deref())
    .bind(body.last_name.trim())
    .bind(body.date_of_birth)
    .bind(body.gender.as_deref())
    .bind(admission_date)
    .bind(body.institution_id)
    .bind(body.class_id)
    .bind(body.section_id)
    .bind(body.academic_year_id)
    .bind(body.guardian_primary_name.as_deref())
    .bind(body.guardian_primary_phone.as_deref())
    .bind(body.guardian_primary_email.as_deref())
    .bind(body.medical_alerts.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a student with this identifier already exists".into())
        }
        _ => map_db_error(e),
    })?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "student",
        row.id,
        "student.created",
        serde_json::json!({"id": row.id, "student_id": row.student_id}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.student.created",
        "student",
        Some(row.id),
        serde_json::json!({"student_id": row.student_id}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_student(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateStudent>,
) -> ApiResult<Json<ApiResponse<Student>>> {
    require(&user, "school.students.update")?;
    if let Some(ref n) = body.first_name {
        non_empty(n, "first_name")?;
    }
    if let Some(ref n) = body.last_name {
        non_empty(n, "last_name")?;
    }

    // One UPDATE with COALESCE: only provided fields change ($1/$2 = id/tenant).
    let sql = String::from(
        "UPDATE school.students SET \
         first_name = COALESCE($3, first_name), \
         middle_name = COALESCE($4, middle_name), \
         last_name = COALESCE($5, last_name), \
         date_of_birth = COALESCE($6, date_of_birth), \
         gender = COALESCE($7, gender), \
         status = COALESCE($8, status), \
         institution_id = COALESCE($9, institution_id), \
         class_id = COALESCE($10, class_id), \
         section_id = COALESCE($11, section_id), \
         academic_year_id = COALESCE($12, academic_year_id), \
         guardian_primary_name = COALESCE($13, guardian_primary_name), \
         guardian_primary_phone = COALESCE($14, guardian_primary_phone), \
         guardian_primary_email = COALESCE($15, guardian_primary_email), \
         medical_alerts = COALESCE($16, medical_alerts), \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 AND status <> 'archived' \
         RETURNING id, tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender, \
                   admission_date, status, institution_id, class_id, section_id, academic_year_id, \
                   guardian_primary_name, guardian_primary_phone, guardian_primary_email, medical_alerts, \
                   created_at, updated_at, archived_at",
    );

    let q = sqlx::query_as::<_, Student>(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(user.tenant_id())
        .bind(body.first_name.as_deref().map(|s| s.trim().to_string()))
        .bind(body.middle_name.flatten())
        .bind(body.last_name.as_deref().map(|s| s.trim().to_string()))
        .bind(body.date_of_birth.flatten())
        .bind(body.gender.as_deref())
        .bind(body.status.as_deref())
        .bind(body.institution_id.flatten())
        .bind(body.class_id.flatten())
        .bind(body.section_id.flatten())
        .bind(body.academic_year_id.flatten())
        .bind(body.guardian_primary_name.as_deref())
        .bind(body.guardian_primary_phone.as_deref())
        .bind(body.guardian_primary_email.as_deref())
        .bind(body.medical_alerts.as_deref());

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.student.updated",
        "student",
        Some(id),
        serde_json::json!({"student_id": row.student_id}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn archive_student(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Student>>> {
    require(&user, "school.students.archive")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, Student>(
        r#"UPDATE school.students
           SET status = 'archived', archived_at = now(), updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status <> 'archived'
           RETURNING id, tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender,
                     admission_date, status, institution_id, class_id, section_id, academic_year_id,
                     guardian_primary_name, guardian_primary_phone, guardian_primary_email, medical_alerts,
                     created_at, updated_at, archived_at"#,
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
        "student",
        row.id,
        "student.archived",
        serde_json::json!({"id": row.id, "student_id": row.student_id}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.student.archived",
        "student",
        Some(id),
        serde_json::json!({"student_id": row.student_id}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// -------------------------------------------------------- enrollment handlers

async fn list_enrollments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(student_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<Enrollment>>>> {
    require(&user, "school.students.view")?;
    let rows: Vec<Enrollment> = sqlx::query_as(
        "SELECT id, tenant_id, student_id_ref, academic_year_id, class_id, section_id, enrolled_from, enrolled_to, status, created_at FROM school.student_enrollments WHERE student_id_ref = $1 AND tenant_id = $2 ORDER BY enrolled_from DESC",
    )
    .bind(student_id)
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_enrollment(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(student_id): Path<Uuid>,
    Json(body): Json<CreateEnrollment>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Enrollment>>)> {
    require(&user, "school.students.create")?;

    // Verify student exists
    let student_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.students WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(student_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !student_exists {
        return Err(ApiError::NotFound);
    }

    // Verify academic year exists
    let ay_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.academic_years WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(body.academic_year_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !ay_exists {
        return Err(ApiError::Validation("academic year does not exist".into()));
    }

    let status = body.status.unwrap_or_else(|| "active".to_string());

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, Enrollment>(
        r#"INSERT INTO school.student_enrollments
           (tenant_id, student_id_ref, academic_year_id, class_id, section_id, enrolled_from, enrolled_to, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
           RETURNING id, tenant_id, student_id_ref, academic_year_id, class_id, section_id, enrolled_from, enrolled_to, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(student_id)
    .bind(body.academic_year_id)
    .bind(body.class_id)
    .bind(body.section_id)
    .bind(body.enrolled_from)
    .bind(body.enrolled_to)
    .bind(status)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "student",
        student_id,
        "student.enrolled",
        serde_json::json!({"student_id": student_id, "academic_year_id": body.academic_year_id}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.student.enrolled",
        "enrollment",
        Some(row.id),
        serde_json::json!({"student_id": student_id}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

// -------------------------------------------------------- guardian handlers

async fn list_guardians(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(student_id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<Guardian>>>> {
    require(&user, "school.students.view")?;
    let rows: Vec<Guardian> = sqlx::query_as(
        "SELECT id, tenant_id, student_id_ref, name, relationship, phone, email, address, is_primary, can_pick_up, created_at, updated_at FROM school.student_guardians WHERE student_id_ref = $1 AND tenant_id = $2 ORDER BY is_primary DESC, name",
    )
    .bind(student_id)
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_guardian(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(student_id): Path<Uuid>,
    Json(body): Json<CreateGuardian>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Guardian>>)> {
    require(&user, "school.students.create")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.relationship, "relationship")?;
    let is_primary = body.is_primary.unwrap_or(false);
    let can_pick_up = body.can_pick_up.unwrap_or(true);

    // If primary, un-set other primaries
    if is_primary {
        sqlx::query(
            "UPDATE school.student_guardians SET is_primary = false WHERE student_id_ref = $1 AND tenant_id = $2",
        )
        .bind(student_id)
        .bind(user.tenant_id())
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    }

    let row = sqlx::query_as::<_, Guardian>(
        r#"INSERT INTO school.student_guardians
           (tenant_id, student_id_ref, name, relationship, phone, email, address, is_primary, can_pick_up, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),now())
           RETURNING id, tenant_id, student_id_ref, name, relationship, phone, email, address, is_primary, can_pick_up, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(student_id)
    .bind(body.name.trim())
    .bind(body.relationship.trim())
    .bind(body.phone.as_deref())
    .bind(body.email.as_deref())
    .bind(body.address.as_deref())
    .bind(is_primary)
    .bind(can_pick_up)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.student.guardian.created",
        "guardian",
        Some(row.id),
        serde_json::json!({"student_id": student_id, "name": row.name}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_guardian(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path((student_id, guardian_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<UpdateGuardian>,
) -> ApiResult<Json<ApiResponse<Guardian>>> {
    require(&user, "school.students.update")?;

    let sql = String::from(
        "UPDATE school.student_guardians SET \
         name = COALESCE($4, name), \
         relationship = COALESCE($5, relationship), \
         phone = COALESCE($6, phone), \
         email = COALESCE($7, email), \
         address = COALESCE($8, address), \
         is_primary = COALESCE($9, is_primary), \
         can_pick_up = COALESCE($10, can_pick_up), \
         updated_at = now() \
         WHERE id = $1 AND tenant_id = $2 AND student_id_ref = $3 \
         RETURNING id, tenant_id, student_id_ref, name, relationship, phone, email, address, is_primary, can_pick_up, created_at, updated_at",
    );

    let q = sqlx::query_as::<_, Guardian>(sqlx::AssertSqlSafe(sql))
        .bind(guardian_id)
        .bind(user.tenant_id())
        .bind(student_id)
        .bind(body.name.as_deref().map(|s| s.trim().to_string()))
        .bind(body.relationship.as_deref().map(|s| s.trim().to_string()))
        .bind(body.phone.as_deref())
        .bind(body.email.as_deref())
        .bind(body.address.as_deref())
        .bind(body.is_primary)
        .bind(body.can_pick_up);

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(map_db_error)?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.student.guardian.updated",
        "guardian",
        Some(guardian_id),
        serde_json::json!({"student_id": student_id}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// -------------------------------------------------------- import handlers

async fn list_import_jobs(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<ImportJob>>>> {
    require(&user, "school.students.import")?;
    let rows: Vec<ImportJob> = sqlx::query_as(
        "SELECT id, tenant_id, file_name, status, total_rows, valid_rows, error_rows, created_by, created_at, completed_at FROM school.student_import_jobs WHERE tenant_id = $1 ORDER BY created_at DESC",
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

async fn create_import_job(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateImportJob>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ImportJob>>)> {
    require(&user, "school.students.import")?;
    non_empty(&body.file_name, "file_name")?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, ImportJob>(
        r#"INSERT INTO school.student_import_jobs
           (tenant_id, file_name, status, total_rows, valid_rows, error_rows, created_by, created_at)
           VALUES ($1,$2,'pending',0,0,0,$3,now())
           RETURNING id, tenant_id, file_name, status, total_rows, valid_rows, error_rows, created_by, created_at, completed_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.file_name.trim())
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "student_import",
        row.id,
        "student.import.started",
        serde_json::json!({"id": row.id, "file_name": row.file_name}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn get_import_job(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ImportJob>>> {
    require(&user, "school.students.import")?;
    let row = sqlx::query_as::<_, ImportJob>(
        "SELECT id, tenant_id, file_name, status, total_rows, valid_rows, error_rows, created_by, created_at, completed_at FROM school.student_import_jobs WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

async fn get_import_errors(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<ImportRow>>>> {
    require(&user, "school.students.import")?;
    let rows: Vec<ImportRow> = sqlx::query_as(
        "SELECT id, tenant_id, import_job_id, row_number, data, is_valid, errors, student_id_ref, created_at FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2 AND is_valid = false ORDER BY row_number",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(rows)))
}

#[derive(Deserialize)]
pub struct SubmitImportRows {
    pub rows: Vec<serde_json::Value>,
}

fn import_row_errors(
    data: &serde_json::Value,
    seen: &mut std::collections::HashSet<String>,
    existing: &std::collections::HashSet<String>,
) -> Vec<String> {
    let mut errors = Vec::new();
    let get = |k: &str| {
        data.get(k)
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
    };
    let student_id = get("student_id");
    if student_id.is_none() {
        errors.push("student_id is required".into());
    }
    if get("first_name").is_none() {
        errors.push("first_name is required".into());
    }
    if get("last_name").is_none() {
        errors.push("last_name is required".into());
    }
    if let Some(dob) = data.get("date_of_birth").and_then(|v| v.as_str())
        && !dob.trim().is_empty()
        && dob.trim().parse::<NaiveDate>().is_err()
    {
        errors.push("date_of_birth must be YYYY-MM-DD".into());
    }
    if let Some(sid) = student_id {
        if existing.contains(sid) {
            errors.push(format!("student_id {sid} already exists"));
        }
        if !seen.insert(sid.to_string()) {
            errors.push(format!("student_id {sid} is duplicated in this file"));
        }
    }
    errors
}

async fn load_existing_student_ids(
    db: &Db,
    tenant_id: Uuid,
) -> ApiResult<std::collections::HashSet<String>> {
    let ids: Vec<String> =
        sqlx::query_scalar("SELECT student_id FROM school.students WHERE tenant_id = $1")
            .bind(tenant_id)
            .fetch_all(db)
            .await
            .map_err(map_db_error)?;
    Ok(ids.into_iter().collect())
}

async fn refresh_import_counts(
    db: &Db,
    tenant_id: Uuid,
    job_id: Uuid,
) -> ApiResult<(i32, i32, i32)> {
    let (total, valid, errors): (i64, i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE is_valid), count(*) FILTER (WHERE NOT is_valid) \
         FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2",
    )
    .bind(job_id)
    .bind(tenant_id)
    .fetch_one(db)
    .await
    .map_err(map_db_error)?;
    sqlx::query(
        "UPDATE school.student_import_jobs SET total_rows = $1, valid_rows = $2, error_rows = $3 WHERE id = $4 AND tenant_id = $5",
    )
    .bind(total)
    .bind(valid)
    .bind(errors)
    .bind(job_id)
    .bind(tenant_id)
    .execute(db)
    .await
    .map_err(map_db_error)?;
    Ok((total as i32, valid as i32, errors as i32))
}

async fn submit_import_rows(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<SubmitImportRows>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.students.import")?;
    if body.rows.is_empty() {
        return Err(ApiError::Validation("rows must not be empty".into()));
    }
    if body.rows.len() > 10_000 {
        return Err(ApiError::Validation(
            "rows exceeds the 10000-row limit".into(),
        ));
    }
    let _job = get_import_job_row(&db, id, user.tenant_id()).await?;
    let existing = load_existing_student_ids(&db, user.tenant_id()).await?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Re-submission replaces rows that have not been inserted yet.
    sqlx::query(
        "DELETE FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2 AND student_id_ref IS NULL",
    )
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let mut seen = std::collections::HashSet::new();
    for (i, data) in body.rows.iter().enumerate() {
        let errors = import_row_errors(data, &mut seen, &existing);
        let is_valid = errors.is_empty();
        sqlx::query(
            "INSERT INTO school.student_import_rows (tenant_id, import_job_id, row_number, data, is_valid, errors, created_at) \
             VALUES ($1,$2,$3,$4,$5,$6,now())",
        )
        .bind(user.tenant_id())
        .bind(id)
        .bind(i as i32 + 1)
        .bind(data)
        .bind(is_valid)
        .bind(serde_json::json!(errors))
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;

    let (total, valid_rows, error_rows) = refresh_import_counts(&db, user.tenant_id(), id).await?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "import_job_id": id,
        "total_rows": total,
        "valid_rows": valid_rows,
        "error_rows": error_rows,
    }))))
}

async fn get_import_job_row(db: &Db, id: Uuid, tenant_id: Uuid) -> ApiResult<ImportJob> {
    sqlx::query_as(
        "SELECT id, tenant_id, file_name, status, total_rows, valid_rows, error_rows, created_by, created_at, completed_at FROM school.student_import_jobs WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(tenant_id)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}

async fn preview_import(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<ImportRow>>>> {
    require(&user, "school.students.import")?;
    let _job = get_import_job_row(&db, id, user.tenant_id()).await?;
    let rows: Vec<ImportRow> = sqlx::query_as(
        "SELECT id, tenant_id, import_job_id, row_number, data, is_valid, errors, student_id_ref, created_at FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2 ORDER BY row_number LIMIT 1000",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

async fn validate_import(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.students.import")?;
    let _job = get_import_job_row(&db, id, user.tenant_id()).await?;
    let (total, valid_rows, error_rows) = validate_import_counts(&db, user.tenant_id(), id).await?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "import_job_id": id,
        "total_rows": total,
        "valid_rows": valid_rows,
        "error_rows": error_rows,
    }))))
}

/// Insert every valid, not-yet-inserted row of a job in one transaction.
/// Shared by confirm (first run) and retry (later runs): rows already
/// inserted keep their student_id_ref, so retries never duplicate students.
async fn run_import_insert(
    db: &Db,
    user: &AuthUser,
    id: Uuid,
    emit_completed_event: bool,
) -> ApiResult<i32> {
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let valid_rows: Vec<ImportRow> = sqlx::query_as(
        "SELECT id, tenant_id, import_job_id, row_number, data, is_valid, errors, student_id_ref, created_at FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2 AND is_valid = true AND student_id_ref IS NULL ORDER BY row_number FOR UPDATE",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_all(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let mut inserted = 0i32;
    for row in &valid_rows {
        let data = &row.data;
        let text = |k: &str| {
            data.get(k)
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
        };
        let uuid_of = |k: &str| text(k).and_then(|s| s.trim().parse::<Uuid>().ok());
        let Some(student_id) = text("student_id") else {
            continue;
        };
        let new_id: Option<Uuid> = sqlx::query_scalar(
            r#"INSERT INTO school.students
               (tenant_id, student_id, first_name, middle_name, last_name, date_of_birth, gender,
                institution_id, class_id, section_id, academic_year_id,
                guardian_primary_name, guardian_primary_phone, guardian_primary_email, medical_alerts,
                admission_date, status, created_at, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
                       COALESCE($16, CURRENT_DATE),'active',now(),now())
               ON CONFLICT (tenant_id, student_id) DO NOTHING
               RETURNING id"#,
        )
        .bind(user.tenant_id())
        .bind(student_id.trim())
        .bind(text("first_name").unwrap_or("").trim())
        .bind(text("middle_name"))
        .bind(text("last_name").unwrap_or("").trim())
        .bind(text("date_of_birth").and_then(|s| s.trim().parse::<NaiveDate>().ok()))
        .bind(text("gender"))
        .bind(uuid_of("institution_id"))
        .bind(uuid_of("class_id"))
        .bind(uuid_of("section_id"))
        .bind(uuid_of("academic_year_id"))
        .bind(text("guardian_name").or_else(|| text("guardian_primary_name")))
        .bind(text("guardian_phone").or_else(|| text("guardian_primary_phone")))
        .bind(text("guardian_email").or_else(|| text("guardian_primary_email")))
        .bind(text("medical_alerts"))
        .bind(text("admission_date").and_then(|s| s.trim().parse::<NaiveDate>().ok()))
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?;

        if let Some(new_id) = new_id {
            sqlx::query(
                "UPDATE school.student_import_rows SET student_id_ref = $1 WHERE id = $2 AND tenant_id = $3",
            )
            .bind(new_id)
            .bind(row.id)
            .bind(user.tenant_id())
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
            inserted += 1;
        }
    }

    let remaining_errors: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2 AND student_id_ref IS NULL AND NOT is_valid",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let status = if remaining_errors > 0 {
        "partially_completed"
    } else {
        "completed"
    };
    sqlx::query(
        "UPDATE school.student_import_jobs SET status = $1, completed_at = now() WHERE id = $2 AND tenant_id = $3",
    )
    .bind(status)
    .bind(id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    if emit_completed_event {
        emit_event(
            &mut *tx,
            user.tenant_id(),
            "student_import",
            id,
            "student.import.completed",
            serde_json::json!({"id": id, "inserted": inserted}),
        )
        .await?;
    }
    tx.commit().await.map_err(map_db_error)?;
    Ok(inserted)
}

async fn confirm_import(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.students.import")?;
    let _job = get_import_job_row(&db, id, user.tenant_id()).await?;
    let inserted = run_import_insert(&db, &user, id, true).await?;
    let job = get_import_job_row(&db, id, user.tenant_id()).await?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "import_job_id": id,
        "inserted": inserted,
        "status": job.status
    }))))
}

async fn retry_import(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "school.students.import")?;
    let _job = get_import_job_row(&db, id, user.tenant_id()).await?;
    // Re-validate first (duplicates may have appeared/disappeared), then
    // insert whatever is now valid and not yet inserted.
    let _ = validate_import_counts(&db, user.tenant_id(), id).await?;
    let inserted = run_import_insert(&db, &user, id, false).await?;
    let job = get_import_job_row(&db, id, user.tenant_id()).await?;
    Ok(Json(ApiResponse::new(serde_json::json!({
        "import_job_id": id,
        "inserted": inserted,
        "status": job.status
    }))))
}

async fn validate_import_counts(db: &Db, tenant_id: Uuid, id: Uuid) -> ApiResult<(i32, i32, i32)> {
    let existing = load_existing_student_ids(db, tenant_id).await?;
    let rows: Vec<ImportRow> = sqlx::query_as(
        "SELECT id, tenant_id, import_job_id, row_number, data, is_valid, errors, student_id_ref, created_at FROM school.student_import_rows WHERE import_job_id = $1 AND tenant_id = $2 AND student_id_ref IS NULL ORDER BY row_number",
    )
    .bind(id)
    .bind(tenant_id)
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    let mut seen = std::collections::HashSet::new();
    let mut tx = db.begin().await.map_err(map_db_error)?;
    for row in &rows {
        let errors = import_row_errors(&row.data, &mut seen, &existing);
        sqlx::query(
            "UPDATE school.student_import_rows SET is_valid = $1, errors = $2 WHERE id = $3 AND tenant_id = $4",
        )
        .bind(errors.is_empty())
        .bind(serde_json::json!(errors))
        .bind(row.id)
        .bind(tenant_id)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    refresh_import_counts(db, tenant_id, id).await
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
            "/api/v1/school-student/openapi.json",
            get(crate::openapi::serve),
        )
        // Students
        .route("/api/v1/students", get(list_students).post(create_student))
        .route(
            "/api/v1/students/{id}",
            get(get_student).patch(update_student),
        )
        .route("/api/v1/students/{id}/archive", post(archive_student))
        // Enrollments
        .route(
            "/api/v1/students/{student_id}/enrollments",
            get(list_enrollments).post(create_enrollment),
        )
        // Guardians
        .route(
            "/api/v1/students/{student_id}/guardians",
            get(list_guardians).post(create_guardian),
        )
        .route(
            "/api/v1/students/{student_id}/guardians/{guardian_id}",
            patch(update_guardian),
        )
        // Imports
        .route(
            "/api/v1/students/imports",
            get(list_import_jobs).post(create_import_job),
        )
        .route("/api/v1/students/imports/{id}", get(get_import_job))
        .route(
            "/api/v1/students/imports/{id}/errors",
            get(get_import_errors),
        )
        .route(
            "/api/v1/students/imports/{id}/rows",
            post(submit_import_rows),
        )
        .route("/api/v1/students/imports/{id}/preview", get(preview_import))
        .route(
            "/api/v1/students/imports/{id}/validate",
            post(validate_import),
        )
        .route(
            "/api/v1/students/imports/{id}/confirm",
            post(confirm_import),
        )
        .route("/api/v1/students/imports/{id}/retry", post(retry_import))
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
