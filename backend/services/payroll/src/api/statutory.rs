//! Statutory preview endpoint: loads this tenant's effective-dated overrides
//! from `payroll.statutory_settings`, then runs the pure India rules. The
//! response is an estimate for preview only and always carries the rules
//! version and the not-a-filing disclaimer.

use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::dto::StatutoryPreviewRequest;
use crate::domain::Money;
use crate::domain::india_statutory::{self, StatutoryBreakdown, StatutoryConfig, StatutoryInput};

pub(super) async fn preview_statutory(
    user: AuthUser,
    Extension(db): Extension<Db>,
    Json(body): Json<StatutoryPreviewRequest>,
) -> ApiResult<Json<ApiResponse<StatutoryBreakdown>>> {
    require(&user, "payroll.view")?;
    let input = parse_preview_input(body)?;
    let mut config = StatutoryConfig::default();
    config.apply_overrides(&load_statutory_overrides(&db, user.tenant_id()).await?);
    Ok(Json(ApiResponse::new(india_statutory::preview(
        input, &config,
    ))))
}

/// Rejects negative amounts before they reach the pure rules; conversions go
/// through `Money`, which keeps everything at two decimal places.
fn parse_preview_input(body: StatutoryPreviewRequest) -> ApiResult<StatutoryInput> {
    if body.gross < Decimal::ZERO {
        return Err(ApiError::Validation("gross cannot be negative".into()));
    }
    if body.basic.is_some_and(|basic| basic < Decimal::ZERO) {
        return Err(ApiError::Validation("basic cannot be negative".into()));
    }
    Ok(StatutoryInput {
        gross: Money::from_decimal(body.gross),
        basic: body.basic.map(Money::from_decimal),
    })
}

/// Currently effective overrides for this tenant, one row per key (the latest
/// `effective_from` wins). Unknown keys are kept here and ignored by
/// `StatutoryConfig::apply_overrides`, so stale settings never break a preview.
async fn load_statutory_overrides(db: &Db, tenant: Uuid) -> ApiResult<Vec<(String, Decimal)>> {
    let rows = sqlx::query_as::<_, (String, Decimal)>(
        r#"SELECT DISTINCT ON (key) key, value
           FROM payroll.statutory_settings
           WHERE tenant_id = $1 AND country_code = 'IN'
             AND effective_from <= CURRENT_DATE
             AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
           ORDER BY key, effective_from DESC"#,
    )
    .bind(tenant)
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    Ok(rows)
}
