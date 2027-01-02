use axum::Json;
use axum::extract::{Extension, Path, Query};
use axum::http::StatusCode;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, enqueue_event, map_db_error};
use hrms_security::{AuthUser, is_elevated, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::{ClaimCreate, ClaimRow, ItemRow, ListQuery, StatusBody};
use super::{Clients, resolve_employee_id, resolve_manager, scope};
use crate::domain::{ClaimStatus, can_transition, total, within_category_limit};

pub(super) async fn create_claim(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<ClaimCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<ClaimRow>>)> {
    require(&user, "expense.submit")?;
    let title = non_empty(&body.title, "title")?;
    if body.items.is_empty() {
        return Err(ApiError::Validation(
            "at least one expense item is required".into(),
        ));
    }
    let currency = body.currency.unwrap_or_else(|| "INR".into()).to_uppercase();
    if currency.len() != 3 {
        return Err(ApiError::Validation(
            "currency must be a 3-letter code".into(),
        ));
    }
    let employee_id = resolve_employee_id(&clients, user.tenant_id(), user.user_id())
        .await
        .ok_or_else(|| {
            ApiError::Validation("no employee record is linked to your account".into())
        })?;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    // Every category must belong to this tenant and the amount must respect its cap.
    for item in &body.items {
        let limit: Option<Decimal> = sqlx::query_scalar(
            "SELECT max_amount_per_item FROM expense.categories WHERE id = $1 AND tenant_id = $2 AND is_active",
        )
        .bind(item.category_id)
        .bind(user.tenant_id())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_db_error)?
        .ok_or_else(|| ApiError::Validation("unknown expense category".into()))?;
        if !within_category_limit(limit, item.amount) {
            return Err(ApiError::Validation(
                "item amount exceeds the category limit".into(),
            ));
        }
    }
    let amounts: Vec<Decimal> = body.items.iter().map(|item| item.amount).collect();
    let claim = sqlx::query_as::<_, ClaimRow>(
        r#"INSERT INTO expense.claims (tenant_id, employee_id, title, currency, total_amount)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id, employee_id, title, currency, total_amount, status, submitted_at,
                     decided_by, decided_at, decision_note, reimbursed_at, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(employee_id)
    .bind(title)
    .bind(currency)
    .bind(total(&amounts))
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    for item in &body.items {
        sqlx::query(
            r#"INSERT INTO expense.items
               (tenant_id, claim_id, category_id, expense_date, amount, description, receipt_url)
               VALUES ($1,$2,$3,$4,$5,$6,$7)"#,
        )
        .bind(user.tenant_id())
        .bind(claim.id)
        .bind(item.category_id)
        .bind(item.expense_date)
        .bind(item.amount)
        .bind(item.description.clone().unwrap_or_default())
        .bind(&item.receipt_url)
        .execute(&mut *tx)
        .await
        .map_err(map_db_error)?;
    }
    tx.commit().await.map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(claim))))
}

pub(super) async fn list_claims(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<ClaimRow>>>> {
    require(&user, "expense.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    if let Some(requested) = query.employee_id
        && scope.as_ref().is_some_and(|ids| !ids.contains(&requested))
    {
        return Err(ApiError::Forbidden);
    }
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, ClaimRow>(
        r#"SELECT id, employee_id, title, currency, total_amount, status, submitted_at,
                  decided_by, decided_at, decision_note, reimbursed_at, created_at
           FROM expense.claims
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::text IS NULL OR status = $4)
             AND ($5::uuid IS NULL OR employee_id = $5)
           ORDER BY created_at DESC LIMIT $6 OFFSET $7"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .bind(query.status)
    .bind(query.employee_id)
    .bind(per_page)
    .bind(query.page.offset())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}

pub(super) async fn get_claim(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApiResponse<serde_json::Value>>> {
    require(&user, "expense.view")?;
    let scope = scope(&clients, &user).await?;
    let claim = sqlx::query_as::<_, ClaimRow>(
        r#"SELECT id, employee_id, title, currency, total_amount, status, submitted_at,
                  decided_by, decided_at, decision_note, reimbursed_at, created_at
           FROM expense.claims WHERE id = $1 AND tenant_id = $2"#,
    )
    .bind(id)
    .bind(user.tenant_id())
    .fetch_optional(&db)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let allowed = match &scope {
        None => true,
        Some(ids) => ids.contains(&claim.employee_id),
    };
    if !allowed {
        return Err(ApiError::Forbidden);
    }
    let items = sqlx::query_as::<_, ItemRow>(
        r#"SELECT id, category_id, expense_date, amount, description, receipt_url
           FROM expense.items WHERE tenant_id = $1 AND claim_id = $2 ORDER BY expense_date"#,
    )
    .bind(user.tenant_id())
    .bind(id)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(
        serde_json::json!({ "claim": claim, "items": items }),
    )))
}

pub(super) async fn set_status(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Path(id): Path<Uuid>,
    Json(body): Json<StatusBody>,
) -> ApiResult<Json<ApiResponse<ClaimRow>>> {
    require(&user, "expense.view")?;
    let target = ClaimStatus::parse(&body.status)
        .ok_or_else(|| ApiError::Validation("invalid claim status".into()))?;
    let tenant = user.tenant_id();
    let elevated = is_elevated(&user.0.roles);
    // Resolve cross-service data before opening the transaction.
    let mine = resolve_employee_id(&clients, tenant, user.user_id()).await;

    let mut tx = db.begin().await.map_err(map_db_error)?;
    let claim = sqlx::query_as::<_, ClaimRow>(
        r#"SELECT id, employee_id, title, currency, total_amount, status, submitted_at,
                  decided_by, decided_at, decision_note, reimbursed_at, created_at
           FROM expense.claims WHERE id = $1 AND tenant_id = $2 FOR UPDATE"#,
    )
    .bind(id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_db_error)?
    .ok_or(ApiError::NotFound)?;
    let from = ClaimStatus::parse(&claim.status).ok_or(ApiError::Internal)?;

    // Authorization first: an unauthorized caller must not learn the state machine.
    match target {
        ClaimStatus::Submitted | ClaimStatus::Cancelled => {
            if mine != Some(claim.employee_id) && !elevated {
                return Err(ApiError::Forbidden);
            }
        }
        ClaimStatus::Approved | ClaimStatus::Rejected => {
            require(&user, "expense.approve")?;
            if !elevated {
                let manager = resolve_manager(&clients, tenant, claim.employee_id).await;
                if manager != Some(user.user_id()) {
                    return Err(ApiError::Forbidden);
                }
            }
            if mine == Some(claim.employee_id) {
                return Err(ApiError::Forbidden);
            }
        }
        ClaimStatus::Reimbursed => {
            require(&user, "expense.approve")?;
            if !elevated {
                let manager = resolve_manager(&clients, tenant, claim.employee_id).await;
                if manager != Some(user.user_id()) {
                    return Err(ApiError::Forbidden);
                }
            }
            // Fail closed: block self-reimbursement, and deny when the actor's
            // employee identity cannot be resolved (cannot prove not self).
            match mine {
                Some(actor_employee) if actor_employee == claim.employee_id => {
                    return Err(ApiError::Forbidden);
                }
                None => return Err(ApiError::Forbidden),
                Some(_) => {}
            }
        }
        ClaimStatus::Draft => return Err(ApiError::Validation("cannot return to draft".into())),
    }

    if !can_transition(from, target) {
        return Err(ApiError::Conflict(format!(
            "cannot move claim from '{}' to '{}'",
            from.as_str(),
            target.as_str()
        )));
    }
    if target == ClaimStatus::Submitted {
        let count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM expense.items WHERE claim_id = $1")
                .bind(id)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_db_error)?;
        if count == 0 {
            return Err(ApiError::Validation("claim has no items".into()));
        }
    }

    let row = sqlx::query_as::<_, ClaimRow>(
        r#"UPDATE expense.claims
           SET status = $3,
               submitted_at = CASE WHEN $3 = 'submitted' THEN now() ELSE submitted_at END,
               decided_by = CASE WHEN $3 IN ('approved','rejected') THEN $4 ELSE decided_by END,
               decided_at = CASE WHEN $3 IN ('approved','rejected') THEN now() ELSE decided_at END,
               decision_note = CASE WHEN $3 IN ('approved','rejected') THEN $5 ELSE decision_note END,
               reimbursed_at = CASE WHEN $3 = 'reimbursed' THEN now() ELSE reimbursed_at END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2
           RETURNING id, employee_id, title, currency, total_amount, status, submitted_at,
                     decided_by, decided_at, decision_note, reimbursed_at, created_at"#,
    )
    .bind(id)
    .bind(tenant)
    .bind(target.as_str())
    .bind(user.user_id())
    .bind(body.note.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(map_db_error)?;

    enqueue_event(
        &mut *tx,
        tenant,
        "expense_claim",
        id,
        "expense.status_changed",
        serde_json::json!({ "status": target.as_str(), "employee_id": claim.employee_id }),
    )
    .await
    .map_err(map_db_error)?;
    tx.commit().await.map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(row)))
}
