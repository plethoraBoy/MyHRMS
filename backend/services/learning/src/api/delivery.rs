use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use uuid::Uuid;

use super::dto::{EnrollmentRow, ListQuery, SessionCreate, SessionRow, StatusUpdate};
use super::{Clients, resolve_employee_id, scope};
use crate::domain::{EnrollmentStatus, can_transition, valid_score};

pub(super) async fn create_session(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(course_id): Path<Uuid>,
    Json(body): Json<SessionCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<SessionRow>>)> {
    require(&user, "learning.manage")?;
    if body.ends_at <= body.starts_at {
        return Err(ApiError::Validation(
            "ends_at must be after starts_at".into(),
        ));
    }
    let capacity = body.capacity.unwrap_or(20);
    if capacity <= 0 {
        return Err(ApiError::Validation("capacity must be positive".into()));
    }
    let course: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM learn.courses WHERE id = $1 AND tenant_id = $2")
            .bind(course_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if course.is_none() {
        return Err(ApiError::NotFound);
    }
    let row = sqlx::query_as::<_, SessionRow>(
        r#"WITH inserted AS (
             INSERT INTO learn.sessions (tenant_id, course_id, starts_at, ends_at, location, facilitator, capacity)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             RETURNING id, course_id, starts_at, ends_at, location, facilitator, capacity
           )
           SELECT id, course_id, starts_at, ends_at, location, facilitator, capacity, 0::bigint AS enrolled_count FROM inserted"#,
    )
    .bind(user.tenant_id())
    .bind(course_id)
    .bind(body.starts_at)
    .bind(body.ends_at)
    .bind(body.location.unwrap_or_else(|| "Online".into()))
    .bind(body.facilitator)
    .bind(capacity)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_sessions(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<SessionRow>>>> {
    require(&user, "learning.view")?;
    let (_, per_page) = query.page.validated()?;
    let rows = sqlx::query_as::<_, SessionRow>(
        r#"SELECT s.id, s.course_id, s.starts_at, s.ends_at, s.location, s.facilitator, s.capacity,
                  (SELECT count(*) FROM learn.enrollments e
                   WHERE e.session_id = s.id AND e.status <> 'cancelled') AS enrolled_count
           FROM learn.sessions s
           WHERE s.tenant_id = $1 AND ($2::uuid IS NULL OR s.course_id = $2)
           ORDER BY s.starts_at DESC LIMIT $3 OFFSET $4"#,
    )
    .bind(user.tenant_id())
    .bind(query.course_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn enroll(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(session_id): Path<Uuid>,
) -> ApiResult<(StatusCode, Json<ApiResponse<EnrollmentRow>>)> {
    require(&user, "learning.view")?;
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Lock the session row so concurrent enrollments cannot oversubscribe it.
    let capacity: Option<i32> = sqlx::query_scalar(
        "SELECT capacity FROM learn.sessions WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(session_id)
    .bind(user.tenant_id())
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let capacity = capacity.ok_or(ApiError::NotFound)?;
    let taken: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM learn.enrollments WHERE session_id = $1 AND status <> 'cancelled'",
    )
    .bind(session_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;
    if taken >= capacity as i64 {
        return Err(ApiError::Conflict("this session is full".into()));
    }
    let inserted = sqlx::query_as::<_, EnrollmentRow>(
        r#"INSERT INTO learn.enrollments (tenant_id, session_id, employee_id)
           VALUES ($1,$2,$3)
           ON CONFLICT (session_id, employee_id) DO NOTHING
           RETURNING id, session_id, employee_id, status, score, completed_at, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(session_id)
    .bind(employee_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?;
    let row = inserted
        .ok_or_else(|| ApiError::Conflict("you are already enrolled in this session".into()))?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "enrollment",
        row.id,
        "learning.enrolled",
        serde_json::json!({ "employee_id": employee_id, "session_id": session_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_enrollments(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<EnrollmentRow>>>> {
    require(&user, "learning.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, EnrollmentRow>(
        r#"SELECT id, session_id, employee_id, status, score, completed_at, created_at
           FROM learn.enrollments
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
           ORDER BY created_at DESC LIMIT $5 OFFSET $6"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn update_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusUpdate>,
) -> ApiResult<Json<ApiResponse<EnrollmentRow>>> {
    require(&user, "learning.view")?;
    let target = EnrollmentStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid enrollment status".into()))?;
    let current = sqlx::query_as::<_, EnrollmentRow>(
        r#"SELECT id, session_id, employee_id, status, score, completed_at, created_at
           FROM learn.enrollments WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;

    let from = EnrollmentStatus::parse(&current.status).ok_or(ApiError::Internal)?;
    if !can_transition(from, target) {
        return Err(ApiError::Conflict(format!(
            "cannot move enrollment from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }
    // Cancelling is self-service; recording attendance/completion is not.
    if target == EnrollmentStatus::Cancelled {
        let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
        if mine != Some(current.employee_id) && !is_elevated(&user.0.roles) {
            return Err(ApiError::Forbidden);
        }
    } else {
        require(&user, "learning.manage")?;
    }
    let score = body.score;
    if !valid_score(score.map(|value| value.to_string().parse::<f64>().unwrap_or(-1.0))) {
        return Err(ApiError::Validation("score must be 0..=100".into()));
    }

    let row = sqlx::query_as::<_, EnrollmentRow>(
        r#"UPDATE learn.enrollments
           SET status = $3,
               score = COALESCE($4, score),
               completed_at = CASE WHEN $3 = 'completed' THEN now() ELSE completed_at END
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, session_id, employee_id, status, score, completed_at, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(target.as_str())
    .bind(score)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
