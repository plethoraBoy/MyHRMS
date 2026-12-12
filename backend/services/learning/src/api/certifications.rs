use axum::Json;
use axum::extract::{Extension, Query};
use axum::http::StatusCode;
use chrono::Utc;
use hrms_common::{ApiError, ApiResponse, ApiResult, non_empty};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::{CertificationCreate, CertificationRow, ListQuery};
use super::{Clients, scope};
use crate::domain::{CertificationState, certification_state};

pub(super) async fn create_certification(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Json(body): Json<CertificationCreate>,
) -> ApiResult<(StatusCode, Json<ApiResponse<CertificationRow>>)> {
    require(&user, "learning.manage")?;
    let employee_exists: Option<Uuid> = {
        let url = format!(
            "{}/internal/employees/{}?tenant_id={}",
            clients.employee_url,
            body.employee_id,
            user.tenant_id()
        );
        let response = reqwest::Client::new()
            .get(url)
            .header("x-internal-token", &clients.internal_token)
            .send()
            .await
            .map_err(|_| ApiError::Internal)?;
        if response.status().is_success() {
            Some(body.employee_id)
        } else {
            None
        }
    };
    if employee_exists.is_none() {
        return Err(ApiError::Validation(
            "employee not found in your tenant".into(),
        ));
    }
    if let Some(expires) = body.expires_on
        && expires < body.issued_on
    {
        return Err(ApiError::Validation(
            "expires_on must not precede issued_on".into(),
        ));
    }
    let row = sqlx::query_as::<_, CertificationRow>(
        r#"INSERT INTO learn.certifications
           (tenant_id, employee_id, name, issuer, issued_on, expires_on, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, employee_id, name, issuer, issued_on, expires_on, created_at"#,
    )
    .bind(user.tenant_id())
    .bind(body.employee_id)
    .bind(non_empty(&body.name, "name")?)
    .bind(body.issuer.unwrap_or_default())
    .bind(body.issued_on)
    .bind(body.expires_on)
    .bind(user.user_id())
    .fetch_one(&db)
    .await
    .map_err(map_db_error)?;
    Ok((StatusCode::CREATED, Json(ApiResponse::new(row))))
}

pub(super) async fn list_certifications(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
    Query(query): Query<ListQuery>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require(&user, "learning.view")?;
    let (_, per_page) = query.page.validated()?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, CertificationRow>(
        r#"SELECT id, employee_id, name, issuer, issued_on, expires_on, created_at
           FROM learn.certifications
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND ($4::uuid IS NULL OR employee_id = $4)
           ORDER BY expires_on NULLS LAST LIMIT $5 OFFSET $6"#,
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

    let today = Utc::now().date_naive();
    Ok(Json(ApiResponse::new(
        rows.into_iter()
            .map(|row| {
                let state = certification_state(row.expires_on, today);
                serde_json::json!({
                    "id": row.id, "employee_id": row.employee_id, "name": row.name,
                    "issuer": row.issuer, "issued_on": row.issued_on, "expires_on": row.expires_on,
                    "created_at": row.created_at, "state": match state {
                        CertificationState::Valid => "valid",
                        CertificationState::ExpiringSoon { .. } => "expiring_soon",
                        CertificationState::Expired => "expired",
                        CertificationState::NoExpiry => "no_expiry",
                    }
                })
            })
            .collect(),
    )))
}

/// Compliance calendar feed: certifications expiring within 90 days or
/// already expired, scoped like the certifications list.
pub(super) async fn upcoming_compliance(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Extension(clients): Extension<Clients>,
) -> ApiResult<Json<ApiResponse<Vec<serde_json::Value>>>> {
    require(&user, "learning.view")?;
    let scope = scope(&clients, &user).await?;
    let ids = scope.clone().unwrap_or_default();
    let rows = sqlx::query_as::<_, CertificationRow>(
        r#"SELECT id, employee_id, name, issuer, issued_on, expires_on, created_at
           FROM learn.certifications
           WHERE tenant_id = $1
             AND ($2::boolean = true OR employee_id = ANY($3))
             AND expires_on IS NOT NULL
             AND expires_on <= CURRENT_DATE + INTERVAL '90 days'
           ORDER BY expires_on LIMIT 200"#,
    )
    .bind(user.tenant_id())
    .bind(scope.is_none())
    .bind(&ids)
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    let today = Utc::now().date_naive();
    Ok(Json(ApiResponse::new(
        rows.into_iter()
            .map(|row| {
                let state = certification_state(row.expires_on, today);
                serde_json::json!({
                    "id": row.id, "employee_id": row.employee_id, "name": row.name,
                    "issuer": row.issuer, "expires_on": row.expires_on,
                    "days_remaining": row.expires_on.map(|d| (d - today).num_days()),
                    "state": match state {
                        CertificationState::Valid => "valid",
                        CertificationState::ExpiringSoon { .. } => "expiring_soon",
                        CertificationState::Expired => "expired",
                        CertificationState::NoExpiry => "no_expiry",
                    }
                })
            })
            .collect(),
    )))
}
