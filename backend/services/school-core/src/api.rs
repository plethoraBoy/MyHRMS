use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use hrms_common::{ApiError, ApiResponse, ApiResult, PageRequest, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, JwtConfig, require};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

// ------------------------------------------------------------------ models

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct Institution {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub code: String,
    pub status: String,
    pub address_line: Option<String>,
    pub city: Option<String>,
    pub state: Option<String>,
    pub postal_code: Option<String>,
    pub country_code: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub website: Option<String>,
    pub configuration: serde_json::Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub archived_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateInstitution {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub address_line: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub country_code: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
    #[serde(default)]
    pub configuration: Option<serde_json::Value>,
}

#[derive(Deserialize)]
pub struct UpdateInstitution {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub address_line: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub country_code: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub website: Option<String>,
    #[serde(default)]
    pub configuration: Option<serde_json::Value>,
}

#[derive(Deserialize)]
pub struct ListInstitutions {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct AcademicYear {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub institution_id: Uuid,
    pub name: String,
    pub code: String,
    pub start_date: chrono::NaiveDate,
    pub end_date: chrono::NaiveDate,
    pub is_active: bool,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateAcademicYear {
    pub name: String,
    pub code: String,
    pub start_date: chrono::NaiveDate,
    pub end_date: chrono::NaiveDate,
    #[serde(default)]
    pub is_active: Option<bool>,
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateAcademicYear {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub start_date: Option<chrono::NaiveDate>,
    #[serde(default)]
    pub end_date: Option<chrono::NaiveDate>,
    #[serde(default)]
    pub is_active: Option<bool>,
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct ListAcademicYears {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct SchoolClass {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub institution_id: Uuid,
    pub name: String,
    pub code: String,
    pub level: i32,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateClass {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub level: Option<i32>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Deserialize)]
pub struct UpdateClass {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub level: Option<i32>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Deserialize)]
pub struct ListClasses {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub institution_id: Option<Uuid>,
}

#[derive(Clone, Debug, Serialize, FromRow)]
pub struct Section {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub class_id: Uuid,
    pub name: String,
    pub code: String,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Deserialize)]
pub struct CreateSection {
    pub name: String,
    pub code: String,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Deserialize)]
pub struct UpdateSection {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Deserialize)]
pub struct ListSections {
    #[serde(flatten)]
    pub page: PageRequest,
    #[serde(default)]
    pub class_id: Option<Uuid>,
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

// ------------------------------------------------------- institutions handlers

async fn list_institutions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListInstitutions>,
) -> ApiResult<Json<ApiResponse<Paginated<Institution>>>> {
    require(&user, "school.institutions.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();
    let search = params.search.as_ref().map(|s| format!("%{}%", s));

    let rows: Vec<Institution> = sqlx::query_as::<_, Institution>(
        r#"SELECT id, tenant_id, name, code, status, address_line, city, state, postal_code,
                  country_code, phone, email, website, configuration, created_at, updated_at, archived_at
           FROM school.institutions
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::text IS NULL OR name ILIKE $3 OR code ILIKE $3)
           ORDER BY name LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(&search)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.institutions
           WHERE tenant_id = $1
             AND ($2::text IS NULL OR status = $2)
             AND ($3::text IS NULL OR name ILIKE $3 OR code ILIKE $3)"#,
    )
    .bind(user.tenant_id())
    .bind(&params.status)
    .bind(&search)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.institutions.list",
        "institution",
        None,
        serde_json::json!({"filter_status": params.status, "search": params.search}),
    )
    .await;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn get_institution(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Institution>>> {
    require(&user, "school.institutions.view")?;
    let row = sqlx::query_as::<_, Institution>(
        "SELECT id, tenant_id, name, code, status, address_line, city, state, postal_code, country_code, phone, email, website, configuration, created_at, updated_at, archived_at FROM school.institutions WHERE id = $1 AND tenant_id = $2",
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
        "school.institution.viewed",
        "institution",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn create_institution(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<CreateInstitution>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Institution>>)> {
    require(&user, "school.institutions.create")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;
    let code = body.code.trim().to_uppercase();
    if code.is_empty() {
        return Err(ApiError::Validation("code is required".into()));
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, Institution>(
        r#"INSERT INTO school.institutions
           (tenant_id, name, code, status, address_line, city, state, postal_code, country_code, phone, email, website, configuration, created_at, updated_at)
           VALUES ($1,$2,$3,'active',$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),now())
           RETURNING id, tenant_id, name, code, status, address_line, city, state, postal_code, country_code, phone, email, website, configuration, created_at, updated_at, archived_at"#,
    )
    .bind(user.tenant_id())
    .bind(non_empty(&body.name, "name")?)
    .bind(code)
    .bind(body.address_line)
    .bind(body.city)
    .bind(body.state)
    .bind(body.postal_code)
    .bind(body.country_code)
    .bind(body.phone)
    .bind(body.email)
    .bind(body.website)
    .bind(body.configuration.unwrap_or(serde_json::json!({})))
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("an institution with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "institution",
        row.id,
        "school.institution.created",
        serde_json::json!({"id": row.id, "name": row.name, "code": row.code}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.institution.created",
        "institution",
        Some(row.id),
        serde_json::json!({"name": row.name, "code": row.code}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_institution(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateInstitution>,
) -> ApiResult<Json<ApiResponse<Institution>>> {
    require(&user, "school.institutions.update")?;

    let _existing = sqlx::query_as::<_, Institution>(
        "SELECT id, tenant_id, name, code, status, address_line, city, state, postal_code, country_code, phone, email, website, configuration, created_at, updated_at, archived_at FROM school.institutions WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    // Build one UPDATE over only the provided fields ($1 = id, $2 = tenant_id).
    let mut set_parts = Vec::new();
    let mut param_count = 2;
    let mut check_name: Option<String> = None;

    if let Some(ref name) = body.name {
        let n = non_empty(name, "name")?;
        set_parts.push(format!("name = ${}", param_count + 1));
        param_count += 1;
        check_name = Some(n);
    }
    if body.code.is_some() {
        set_parts.push(format!("code = ${}", param_count + 1));
        param_count += 1;
    }
    if body.status.is_some() {
        set_parts.push(format!("status = ${}", param_count + 1));
        param_count += 1;
    }
    if body.address_line.is_some() {
        set_parts.push(format!("address_line = ${}", param_count + 1));
        param_count += 1;
    }
    if body.city.is_some() {
        set_parts.push(format!("city = ${}", param_count + 1));
        param_count += 1;
    }
    if body.state.is_some() {
        set_parts.push(format!("state = ${}", param_count + 1));
        param_count += 1;
    }
    if body.postal_code.is_some() {
        set_parts.push(format!("postal_code = ${}", param_count + 1));
        param_count += 1;
    }
    if body.country_code.is_some() {
        set_parts.push(format!("country_code = ${}", param_count + 1));
        param_count += 1;
    }
    if body.phone.is_some() {
        set_parts.push(format!("phone = ${}", param_count + 1));
        param_count += 1;
    }
    if body.email.is_some() {
        set_parts.push(format!("email = ${}", param_count + 1));
        param_count += 1;
    }
    if body.website.is_some() {
        set_parts.push(format!("website = ${}", param_count + 1));
        param_count += 1;
    }
    if body.configuration.is_some() {
        set_parts.push(format!("configuration = ${}", param_count + 1));
        param_count += 1;
    }

    if set_parts.is_empty() {
        return Err(ApiError::Validation("no fields to update".into()));
    }

    // Build query with named parameters is not supported by sqlx in this way easily;
    // use positional with a carefully ordered bind. We'll construct the full query string.
    let query = format!(
        "UPDATE school.institutions SET {} WHERE id = ${} AND tenant_id = ${} RETURNING id, tenant_id, name, code, status, address_line, city, state, postal_code, country_code, phone, email, website, configuration, created_at, updated_at, archived_at",
        set_parts.join(", "),
        param_count + 1,
        param_count + 2
    );

    let mut q = sqlx::query_as::<_, Institution>(sqlx::AssertSqlSafe(query));
    if let Some(n) = check_name {
        q = q.bind(n);
    }
    if let Some(ref c) = body.code {
        q = q.bind(c.trim().to_uppercase());
    }
    if let Some(ref s) = body.status {
        q = q.bind(s);
    }
    if let Some(ref a) = body.address_line {
        q = q.bind(a);
    }
    if let Some(ref c) = body.city {
        q = q.bind(c);
    }
    if let Some(ref s) = body.state {
        q = q.bind(s);
    }
    if let Some(ref p) = body.postal_code {
        q = q.bind(p);
    }
    if let Some(ref c) = body.country_code {
        q = q.bind(c);
    }
    if let Some(ref p) = body.phone {
        q = q.bind(p);
    }
    if let Some(ref e) = body.email {
        q = q.bind(e);
    }
    if let Some(ref w) = body.website {
        q = q.bind(w);
    }
    if let Some(ref cfg) = body.configuration {
        q = q.bind(cfg);
    }
    q = q.bind(id).bind(user.tenant_id());

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = q
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                ApiError::Conflict("an institution with this code already exists".into())
            }
            _ => map_db_error(e),
        })?
        .ok_or(ApiError::NotFound)?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "institution",
        row.id,
        "school.institution.updated",
        serde_json::json!({"id": row.id, "name": row.name}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.institution.updated",
        "institution",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn archive_institution(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Institution>>> {
    require(&user, "school.institutions.archive")?;
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, Institution>(
        r#"UPDATE school.institutions
           SET status = 'archived', archived_at = now(), updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status <> 'archived'
           RETURNING id, tenant_id, name, code, status, address_line, city, state, postal_code, country_code, phone, email, website, configuration, created_at, updated_at, archived_at"#,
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
        "institution",
        row.id,
        "school.institution.archived",
        serde_json::json!({"id": row.id, "name": row.name}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.institution.archived",
        "institution",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// ------------------------------------------------- academic year handlers

async fn list_academic_years(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListAcademicYears>,
) -> ApiResult<Json<ApiResponse<Paginated<AcademicYear>>>> {
    require(&user, "school.academic_years.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();

    let rows: Vec<AcademicYear> = sqlx::query_as::<_, AcademicYear>(
        r#"SELECT id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at
           FROM school.academic_years
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR institution_id = $2)
             AND ($3::text IS NULL OR status = $3)
           ORDER BY start_date DESC LIMIT $4 OFFSET $5"#,
    )
    .bind(user.tenant_id())
    .bind(params.institution_id)
    .bind(&params.status)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.academic_years
           WHERE tenant_id = $1
             AND ($2::uuid IS NULL OR institution_id = $2)
             AND ($3::text IS NULL OR status = $3)"#,
    )
    .bind(user.tenant_id())
    .bind(params.institution_id)
    .bind(&params.status)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn get_academic_year(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<AcademicYear>>> {
    require(&user, "school.academic_years.view")?;
    let row = sqlx::query_as::<_, AcademicYear>(
        "SELECT id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at FROM school.academic_years WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

async fn create_academic_year_for_institution(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(institution_id): Path<Uuid>,
    Json(body): Json<CreateAcademicYear>,
) -> ApiResult<(StatusCode, Json<ApiResponse<AcademicYear>>)> {
    require(&user, "school.academic_years.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;
    if body.end_date < body.start_date {
        return Err(ApiError::Validation(
            "end_date must be >= start_date".into(),
        ));
    }

    // Verify institution exists
    let inst_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.institutions WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(institution_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !inst_exists {
        return Err(ApiError::NotFound);
    }

    let status = body.status.as_deref().unwrap_or("planned");
    let is_active = body.is_active.unwrap_or(false);

    let mut tx = db.begin().await.map_err(map_db_error)?;
    if is_active {
        sqlx::query(
            "UPDATE school.academic_years SET is_active = false, updated_at = now() WHERE institution_id = $1 AND tenant_id = $2",
        )
        .bind(institution_id)
        .bind(user.tenant_id())
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }

    let row = sqlx::query_as::<_, AcademicYear>(
        r#"INSERT INTO school.academic_years
           (tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),now())
           RETURNING id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(institution_id)
    .bind(non_empty(&body.name, "name")?)
    .bind(body.code.trim().to_uppercase())
    .bind(body.start_date)
    .bind(body.end_date)
    .bind(is_active)
    .bind(status)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("an academic year with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    emit_event(
        &mut *tx,
        user.tenant_id(),
        "academic_year",
        row.id,
        "school.academic_year.created",
        serde_json::json!({"id": row.id, "name": row.name, "code": row.code}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.academic_year.created",
        "academic_year",
        Some(row.id),
        serde_json::json!({"name": row.name, "code": row.code}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_academic_year(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateAcademicYear>,
) -> ApiResult<Json<ApiResponse<AcademicYear>>> {
    require(&user, "school.academic_years.manage")?;

    let existing = sqlx::query_as::<_, AcademicYear>(
        "SELECT id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at FROM school.academic_years WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    let start_date = body.start_date.unwrap_or(existing.start_date);
    let end_date = body.end_date.unwrap_or(existing.end_date);
    if end_date < start_date {
        return Err(ApiError::Validation(
            "end_date must be >= start_date".into(),
        ));
    }

    let mut set_clause = String::new();
    let mut pc = 2;

    if body.name.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("name = ${}", pc + 1));
        pc += 1;
    }
    if body.code.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("code = ${}", pc + 1));
        pc += 1;
    }
    if body.start_date.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("start_date = ${}", pc + 1));
        pc += 1;
    }
    if body.end_date.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("end_date = ${}", pc + 1));
        pc += 1;
    }
    if body.is_active.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("is_active = ${}", pc + 1));
        pc += 1;
    }
    if body.status.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("status = ${}", pc + 1));
        pc += 1;
    }

    if set_clause.is_empty() {
        return Err(ApiError::Validation("no fields to update".into()));
    }

    set_clause.push_str(", updated_at = now()");

    let query = format!(
        "UPDATE school.academic_years SET {} WHERE id = ${} AND tenant_id = ${} RETURNING id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at",
        set_clause,
        pc + 1,
        pc + 2
    );

    let mut q = sqlx::query_as::<_, AcademicYear>(sqlx::AssertSqlSafe(query));
    if let Some(ref n) = body.name {
        q = q.bind(n);
    }
    if let Some(ref c) = body.code {
        q = q.bind(c.trim().to_uppercase());
    }
    if let Some(d) = body.start_date {
        q = q.bind(d);
    }
    if let Some(d) = body.end_date {
        q = q.bind(d);
    }
    if let Some(a) = body.is_active {
        q = q.bind(a);
    }
    if let Some(ref s) = body.status {
        q = q.bind(s);
    }
    q = q.bind(id).bind(user.tenant_id());

    // If activating, deactivate others
    if body.is_active == Some(true) {
        let inst_id = existing.institution_id;
        sqlx::query(
            "UPDATE school.academic_years SET is_active = false, updated_at = now() WHERE institution_id = $1 AND tenant_id = $2 AND id <> $3",
        )
        .bind(inst_id)
        .bind(user.tenant_id())
        .bind(id)
        .execute(&db)
        .await
        .map_err(map_db_error)?;
    }

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                ApiError::Conflict("an academic year with this code already exists".into())
            }
            _ => map_db_error(e),
        })?
        .ok_or(ApiError::NotFound)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.academic_year.updated",
        "academic_year",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

async fn activate_academic_year(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<AcademicYear>>> {
    require(&user, "school.academic_years.manage")?;

    let existing = sqlx::query_as::<_, AcademicYear>(
        "SELECT id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at FROM school.academic_years WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    sqlx::query(
        "UPDATE school.academic_years SET is_active = false, updated_at = now() WHERE institution_id = $1 AND tenant_id = $2",
    )
    .bind(existing.institution_id)
    .bind(user.tenant_id())
    .execute(&mut *tx)
    .await
    .map_err(map_db_error)?;

    let row = sqlx::query_as::<_, AcademicYear>(
        r#"UPDATE school.academic_years
           SET is_active = true, status = 'active', updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, tenant_id, institution_id, name, code, start_date, end_date, is_active, status, created_at, updated_at"#,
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
        "academic_year",
        row.id,
        "school.academic_year.activated",
        serde_json::json!({"id": row.id, "name": row.name}),
    )
    .await?;
    tx.commit().await.map_err(map_db_error)?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.academic_year.activated",
        "academic_year",
        Some(id),
        serde_json::json!({"name": row.name}),
    )
    .await;

    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------------------- class handlers

async fn list_classes(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListClasses>,
) -> ApiResult<Json<ApiResponse<Paginated<SchoolClass>>>> {
    require(&user, "school.academic_structure.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();

    let rows: Vec<SchoolClass> = sqlx::query_as::<_, SchoolClass>(
        r#"SELECT id, tenant_id, institution_id, name, code, level, is_active, created_at, updated_at
           FROM school.classes
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR institution_id = $2)
           ORDER BY name LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(params.institution_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.classes
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR institution_id = $2)"#,
    )
    .bind(user.tenant_id())
    .bind(params.institution_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn get_class(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<SchoolClass>>> {
    require(&user, "school.academic_structure.view")?;
    let row = sqlx::query_as::<_, SchoolClass>(
        "SELECT id, tenant_id, institution_id, name, code, level, is_active, created_at, updated_at FROM school.classes WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

async fn create_class(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(institution_id): Path<Uuid>,
    Json(body): Json<CreateClass>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SchoolClass>>)> {
    require(&user, "school.academic_structure.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;
    let level = body.level.unwrap_or(1);
    let is_active = body.is_active.unwrap_or(true);

    let inst_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.institutions WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(institution_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !inst_exists {
        return Err(ApiError::NotFound);
    }

    let row = sqlx::query_as::<_, SchoolClass>(
        r#"INSERT INTO school.classes
           (tenant_id, institution_id, name, code, level, is_active, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,now(),now())
           RETURNING id, tenant_id, institution_id, name, code, level, is_active, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(institution_id)
    .bind(non_empty(&body.name, "name")?)
    .bind(body.code.trim().to_uppercase())
    .bind(level)
    .bind(is_active)
    .fetch_one(&db)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a class with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.class.created",
        "class",
        Some(row.id),
        serde_json::json!({"name": row.name, "code": row.code}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_class(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateClass>,
) -> ApiResult<Json<ApiResponse<SchoolClass>>> {
    require(&user, "school.academic_structure.manage")?;

    let mut set_clause = String::new();
    let mut pc = 2;

    if body.name.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("name = ${}", pc + 1));
        pc += 1;
    }
    if body.code.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("code = ${}", pc + 1));
        pc += 1;
    }
    if body.level.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("level = ${}", pc + 1));
        pc += 1;
    }
    if body.is_active.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("is_active = ${}", pc + 1));
        pc += 1;
    }

    if set_clause.is_empty() {
        return Err(ApiError::Validation("no fields to update".into()));
    }

    set_clause.push_str(", updated_at = now()");
    let query = format!(
        "UPDATE school.classes SET {} WHERE id = ${} AND tenant_id = ${} RETURNING id, tenant_id, institution_id, name, code, level, is_active, created_at, updated_at",
        set_clause,
        pc + 1,
        pc + 2
    );

    let mut q = sqlx::query_as::<_, SchoolClass>(sqlx::AssertSqlSafe(query));
    if let Some(ref n) = body.name {
        q = q.bind(n);
    }
    if let Some(ref c) = body.code {
        q = q.bind(c.trim().to_uppercase());
    }
    if let Some(l) = body.level {
        q = q.bind(l);
    }
    if let Some(a) = body.is_active {
        q = q.bind(a);
    }
    q = q.bind(id).bind(user.tenant_id());

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                ApiError::Conflict("a class with this code already exists".into())
            }
            _ => map_db_error(e),
        })?
        .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------------------- section handlers

async fn list_sections(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(params): Query<ListSections>,
) -> ApiResult<Json<ApiResponse<Paginated<Section>>>> {
    require(&user, "school.academic_structure.view")?;
    let (_, per_page) = params.page.validated()?;
    let offset = params.page.offset();

    let rows: Vec<Section> = sqlx::query_as::<_, Section>(
        r#"SELECT id, tenant_id, class_id, name, code, is_active, created_at, updated_at
           FROM school.sections
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR class_id = $2)
           ORDER BY name LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(params.class_id)
    .bind(per_page)
    .bind(offset)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let total: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM school.sections
           WHERE tenant_id = $1 AND ($2::uuid IS NULL OR class_id = $2)"#,
    )
    .bind(user.tenant_id())
    .bind(params.class_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    Ok(Json(ApiResponse::new(paginated(rows, total, &params.page))))
}

async fn create_section(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(class_id): Path<Uuid>,
    Json(body): Json<CreateSection>,
) -> ApiResult<(StatusCode, Json<ApiResponse<Section>>)> {
    require(&user, "school.academic_structure.manage")?;
    non_empty(&body.name, "name")?;
    non_empty(&body.code, "code")?;
    let is_active = body.is_active.unwrap_or(true);

    let cls_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM school.classes WHERE id = $1 AND tenant_id = $2)",
    )
    .bind(class_id)
    .bind(user.tenant_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;

    if !cls_exists {
        return Err(ApiError::NotFound);
    }

    let row = sqlx::query_as::<_, Section>(
        r#"INSERT INTO school.sections
           (tenant_id, class_id, name, code, is_active, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,now(),now())
           RETURNING id, tenant_id, class_id, name, code, is_active, created_at, updated_at"#,
    )
    .bind(user.tenant_id())
    .bind(class_id)
    .bind(non_empty(&body.name, "name")?)
    .bind(body.code.trim().to_uppercase())
    .bind(is_active)
    .fetch_one(&db)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            ApiError::Conflict("a section with this code already exists".into())
        }
        _ => map_db_error(e),
    })?;

    audit(
        &db,
        user.user_id(),
        user.tenant_id(),
        "school.section.created",
        "section",
        Some(row.id),
        serde_json::json!({"name": row.name, "code": row.code}),
    )
    .await;

    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

async fn update_section(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateSection>,
) -> ApiResult<Json<ApiResponse<Section>>> {
    require(&user, "school.academic_structure.manage")?;

    let mut set_clause = String::new();
    let mut pc = 2;

    if body.name.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("name = ${}", pc + 1));
        pc += 1;
    }
    if body.code.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("code = ${}", pc + 1));
        pc += 1;
    }
    if body.is_active.is_some() {
        if !set_clause.is_empty() {
            set_clause.push_str(", ");
        }
        set_clause.push_str(&format!("is_active = ${}", pc + 1));
        pc += 1;
    }

    if set_clause.is_empty() {
        return Err(ApiError::Validation("no fields to update".into()));
    }

    set_clause.push_str(", updated_at = now()");
    let query = format!(
        "UPDATE school.sections SET {} WHERE id = ${} AND tenant_id = ${} RETURNING id, tenant_id, class_id, name, code, is_active, created_at, updated_at",
        set_clause,
        pc + 1,
        pc + 2
    );

    let mut q = sqlx::query_as::<_, Section>(sqlx::AssertSqlSafe(query));
    if let Some(ref n) = body.name {
        q = q.bind(n);
    }
    if let Some(ref c) = body.code {
        q = q.bind(c.trim().to_uppercase());
    }
    if let Some(a) = body.is_active {
        q = q.bind(a);
    }
    q = q.bind(id).bind(user.tenant_id());

    let row = q
        .fetch_optional(&db)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                ApiError::Conflict("a section with this code already exists".into())
            }
            _ => map_db_error(e),
        })?
        .ok_or(ApiError::NotFound)?;

    Ok(Json(ApiResponse::new(row)))
}

// ---------------------------------------------------------------------- router

pub fn router(db: Db, jwt: JwtConfig, internal_token: String) -> Router {
    let _ = internal_token; // reserved for service-to-service calls

    Router::new()
        .route("/healthz", get(healthz))
        .route("/health/live", get(healthz))
        .route("/readyz", get(readyz))
        .route("/health/ready", get(readyz))
        .route("/metrics", get(metrics))
        .route(
            "/api/v1/school-core/openapi.json",
            get(crate::openapi::serve),
        )
        // Institutions
        .route(
            "/api/v1/schools",
            get(list_institutions).post(create_institution),
        )
        .route(
            "/api/v1/schools/{id}",
            get(get_institution)
                .patch(update_institution)
                .delete(archive_institution),
        )
        .route("/api/v1/schools/{id}/archive", post(archive_institution))
        // Academic years
        .route(
            "/api/v1/schools/{institution_id}/academic-years",
            get(list_academic_years).post(create_academic_year_for_institution),
        )
        .route(
            "/api/v1/academic-years/{id}",
            get(get_academic_year).patch(update_academic_year),
        )
        .route(
            "/api/v1/academic-years/{id}/activate",
            post(activate_academic_year),
        )
        // Classes
        .route(
            "/api/v1/schools/{institution_id}/classes",
            get(list_classes).post(create_class),
        )
        .route("/api/v1/classes/{id}", get(get_class).patch(update_class))
        // Sections
        .route(
            "/api/v1/classes/{class_id}/sections",
            get(list_sections).post(create_section),
        )
        .route("/api/v1/sections/{id}", patch(update_section))
        .layer(axum::middleware::from_fn(
            hrms_database::tenant_db_middleware,
        ))
        .layer(axum::middleware::from_fn(hrms_common::request_log))
        .layer(axum::middleware::from_fn(hrms_common::request_timeout))
        .layer(axum::extract::Extension(db))
        // Outermost: must run before tenant_db_middleware and the AuthUser
        // extractor, both of which read Extension<JwtConfig>.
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
