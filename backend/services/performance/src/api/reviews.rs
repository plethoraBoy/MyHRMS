use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use uuid::Uuid;

use super::dto::{
    CompetencyRating, FeedbackCreate, FeedbackRow, ListQuery, ManagerAssessment, ReviewCreate,
    ReviewRow, SelfAssessment,
};
use super::{Clients, in_scope, resolve_employee_id, resolve_manager, scope};
use crate::domain::{ReviewStatus, can_complete, can_submit_self, valid_rating};

pub(super) async fn list_reviews(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ReviewRow>>>> {
    require(&user, "performance.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, ReviewRow>(
        r#"SELECT id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at
           FROM perf.reviews
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
             AND ($5::uuid IS NULL OR cycle_id = $5)
             AND ($6::text IS NULL OR status = $6)
           ORDER BY created_at DESC LIMIT $7 OFFSET $8"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.employee_id)
    .bind(query.cycle_id)
    .bind(query.status)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn create_review(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<ReviewCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ReviewRow>>)> {
    require(&user, "performance.manage")?;
    let cycle: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM perf.cycles WHERE id = $1 AND tenant_id = $2")
            .bind(body.cycle_id)
            .bind(user.tenant_id())
            .fetch_optional(&db)
            .await
            .map_err(map_db_error)?;
    if cycle.is_none() {
        return Err(ApiError::Validation(
            "cycle not found in your tenant".into(),
        ));
    }
    // Reviewer is the manager's user id, resolved through the employee service.
    let reviewer_id = resolve_manager(&clients, user.tenant_id(), body.employee_id).await;
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"INSERT INTO perf.reviews (tenant_id, cycle_id, employee_id, reviewer_id)
           VALUES ($1,$2,$3,$4)
           RETURNING id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.cycle_id)
    .bind(body.employee_id)
    .bind(reviewer_id)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn get_review(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<ReviewRow>>> {
    require(&user, "performance.view")?;
    let scope = scope(&clients, &user).await?;
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"SELECT id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at
           FROM perf.reviews WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    if !in_scope(&scope, row.employee_id) {
        return Err(ApiError::Forbidden);
    }
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn submit_self(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<SelfAssessment>,
) -> ApiResult<Json<ApiResponse<ReviewRow>>> {
    require(&user, "performance.view")?;
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or(ApiError::Forbidden)?;
    let review = load_review(&db, user.tenant_id(), id).await?;
    if review.employee_id != mine {
        return Err(ApiError::Forbidden);
    }
    let status = ReviewStatus::parse(&review.status).ok_or(ApiError::Internal)?;
    if !can_submit_self(status) {
        return Err(ApiError::Conflict(
            "self-assessment was already submitted".into(),
        ));
    }
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"UPDATE perf.reviews SET self_assessment = $3, status = $4, updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(non_empty(&body.self_assessment, "self_assessment")?)
    .bind(ReviewStatus::SelfSubmitted.as_str())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn submit_manager(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<ManagerAssessment>,
) -> ApiResult<Json<ApiResponse<ReviewRow>>> {
    require(&user, "performance.review")?;
    if !valid_rating(body.rating) {
        return Err(ApiError::Validation(
            "rating must be 1.0..=5.0 in 0.1 steps".into(),
        ));
    }
    let review = load_review(&db, user.tenant_id(), id).await?;
    if !is_elevated(&user.0.roles) && review.reviewer_id != Some(user.user_id()) {
        return Err(ApiError::Forbidden);
    }
    let status = ReviewStatus::parse(&review.status).ok_or(ApiError::Internal)?;
    if !can_complete(status) {
        return Err(ApiError::Conflict("review is already completed".into()));
    }
    let mut tx = db.begin().await.map_err(map_db_error)?;
    let row = sqlx::query_as::<_, ReviewRow>(
        r#"UPDATE perf.reviews
           SET manager_assessment = $3, rating = $4, status = $5, updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = $6
           RETURNING id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .bind(non_empty(&body.manager_assessment, "manager_assessment")?)
    .bind(body.rating)
    .bind(ReviewStatus::Completed.as_str())
    .bind(&review.status)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or_else(|| ApiError::Conflict("review was completed meanwhile".into()))?;
    enqueue_event(
        &mut *tx,
        user.tenant_id(),
        "review",
        id,
        "performance.review_completed",
        serde_json::json!({ "employee_id": review.employee_id, "rating": body.rating }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}

pub(super) async fn list_feedback(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<FeedbackRow>>>> {
    require(&user, "performance.view")?;
    let scope = scope(&clients, &user).await?;
    let review = load_review(&db, user.tenant_id(), id).await?;
    if !in_scope(&scope, review.employee_id) {
        return Err(ApiError::Forbidden);
    }
    let rows = sqlx::query_as::<_, FeedbackRow>(
        r#"SELECT id, review_id, author_id, kind, comment, created_at
           FROM perf.review_feedback WHERE tenant_id = $1 AND review_id = $2 ORDER BY created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn add_feedback(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<FeedbackCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<FeedbackRow>>)> {
    require(&user, "performance.view")?;
    let review = load_review(&db, user.tenant_id(), id).await?;
    let mine = resolve_employee_id(&clients, user.tenant_id(), user.user_id()).await;
    let elevated = is_elevated(&user.0.roles);
    let is_owner = mine == Some(review.employee_id);
    let is_reviewer = review.reviewer_id == Some(user.user_id());
    if !(elevated || is_owner || is_reviewer) {
        return Err(ApiError::Forbidden);
    }
    let kind = body.kind.unwrap_or_else(|| {
        if is_owner {
            "self".into()
        } else if is_reviewer || elevated {
            "manager".into()
        } else {
            "peer".into()
        }
    });
    if !["self", "manager", "peer"].contains(&kind.as_str()) {
        return Err(ApiError::Validation(
            "kind must be self, manager or peer".into(),
        ));
    }
    if kind == "manager" && !(is_reviewer || elevated) {
        return Err(ApiError::Forbidden);
    }
    let row = sqlx::query_as::<_, FeedbackRow>(
        r#"INSERT INTO perf.review_feedback (tenant_id, review_id, author_id, kind, comment)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, review_id, author_id, kind, comment, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(user.user_id())
    .bind(kind)
    .bind(non_empty(&body.comment, "comment")?)
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn rate_competency(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<CompetencyRating>,
) -> ApiResult<StatusCode> {
    require(&user, "performance.review")?;
    if !valid_rating(body.rating) {
        return Err(ApiError::Validation(
            "rating must be 1.0..=5.0 in 0.1 steps".into(),
        ));
    }
    let review = load_review(&db, user.tenant_id(), id).await?;
    if !is_elevated(&user.0.roles) && review.reviewer_id != Some(user.user_id()) {
        return Err(ApiError::Forbidden);
    }
    let competency: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM perf.competencies WHERE id = $1 AND (tenant_id IS NULL OR tenant_id = $2)",
    )
    .bind(body.competency_id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    if competency.is_none() {
        return Err(ApiError::NotFound);
    }
    sqlx::query(
        r#"INSERT INTO perf.review_competencies (tenant_id, review_id, competency_id, rating)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (review_id, competency_id) DO UPDATE SET rating = EXCLUDED.rating"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(body.competency_id)
    .bind(body.rating)
    .execute(&db)
    .await
    .map_err(map_db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn load_review(db: &Db, tenant: Uuid, id: Uuid) -> ApiResult<ReviewRow> {
    sqlx::query_as::<_, ReviewRow>(
        r#"SELECT id, cycle_id, employee_id, reviewer_id, self_assessment, manager_assessment, rating, status, created_at
           FROM perf.reviews WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)
}
