use axum::Json;
use axum::extract::{Extension, Path};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{OfferCreate, OfferRow, StatusChange};
use super::stages::{hired_stage_key, stage_by_key};
use crate::domain::{OfferStatus, StageKind};

pub(super) async fn create_offer(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<OfferCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<OfferRow>>)> {
    require(&user, "recruitment.manage")?;
    if body.salary_amount <= Decimal::ZERO {
        return Err(ApiError::Validation(
            "salary_amount must be positive".into(),
        ));
    }
    let application: Option<String> = sqlx::query_scalar(
        "SELECT stage FROM recruit.applications WHERE id = $1 AND tenant_id = $2",
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?;
    let application = application.ok_or(ApiError::NotFound)?;
    let stage = stage_by_key(&db, user.tenant_id(), &application).await?;
    if stage.kind != StageKind::Pipeline {
        return Err(ApiError::Conflict(
            "application is already in a terminal stage".into(),
        ));
    }
    let currency = body.currency.unwrap_or_else(|| "INR".into()).to_uppercase();
    if currency.len() != 3 {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let row = sqlx::query_as::<_, OfferRow>(
        r#"INSERT INTO recruit.offers
           (tenant_id, application_id, position_title, salary_amount, currency, created_by)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, application_id, position_title, salary_amount, currency, status, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .bind(non_empty(&body.position_title, "position_title")?)
    .bind(body.salary_amount)
    .bind(currency)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_offers(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<Vec<OfferRow>>>> {
    require(&user, "recruitment.view")?;
    let rows = sqlx::query_as::<_, OfferRow>(
        r#"SELECT id, application_id, position_title, salary_amount, currency, status, created_at
           FROM recruit.offers WHERE tenant_id = $1 AND application_id = $2 ORDER BY created_at DESC"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn set_offer_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusChange>,
) -> ApiResult<Json<ApiResponse<OfferRow>>> {
    let tenant = user.tenant_id();
    let target = OfferStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid offer status".into()))?;
    // Approval is a separate permission from day-to-day management.
    if matches!(target, OfferStatus::Approved | OfferStatus::Rejected) {
        require(&user, "recruitment.approve")?;
    } else {
        require(&user, "recruitment.manage")?;
    }

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let (offer_status, application_id): (String, Uuid) = sqlx::query_as(
        "SELECT status, application_id FROM recruit.offers WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let from = OfferStatus::parse(&offer_status).ok_or(ApiError::Internal)?;
    if !from.can_move_to(target) {
        return Err(ApiError::Conflict(format!(
            "cannot move offer from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }

    let row = sqlx::query_as::<_, OfferRow>(
        r#"UPDATE recruit.offers
           SET status = $3,
               decided_by = CASE WHEN $3 IN ('approved','rejected') THEN $4 ELSE decided_by END,
               decided_at = CASE WHEN $3 IN ('approved','rejected') THEN now() ELSE decided_at END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, application_id, position_title, salary_amount, currency, status, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(target.as_str())
    .bind(user.user_id())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    // Accepting an offer is the only event that hires someone: the pipeline
    // follows it instead of relying on the user to move the card.
    if target == OfferStatus::Accepted {
        let hired = hired_stage_key(&db, tenant).await?;
        sqlx::query("UPDATE recruit.applications SET stage = $3, updated_at = now() WHERE id = $1 AND tenant_id = $2")
            .bind(application_id)
            .bind(tenant)
            .bind(hired)
            .execute(&mut *tx)
            .await
            .map_err(map_db_error)?;
    }
    enqueue_event(
        &mut *tx,
        tenant,
        "offer",
        id,
        "recruitment.offer_status_changed",
        serde_json::json!({ "status": target.as_str(), "application_id": application_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
