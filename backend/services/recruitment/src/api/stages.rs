use axum::Json;
use axum::extract::Extension;
use hrms_common::{ApiError, ApiResponse, ApiResult};
use hrms_database::{Db, map_db_error};
use hrms_security::{AuthUser, require};
use uuid::Uuid;

use super::dto::StageRow;
use crate::domain::{StageInfo, StageKind};

/// Resolves the tenant's effective stages: platform defaults overridden by
/// tenant-specific rows with the same key.
pub(super) async fn effective_stages(db: &Db, tenant: Uuid) -> ApiResult<Vec<StageInfo>> {
    let rows: Vec<(String, i32, String)> = sqlx::query_as(
        r#"SELECT key, position, kind FROM recruit.stages
           WHERE tenant_id IS NULL OR tenant_id = $1
           ORDER BY tenant_id NULLS FIRST, key"#,
    )
    .bind(tenant)
    .fetch_all(db)
    .await
    .map_err(map_db_error)?;
    let mut map: std::collections::BTreeMap<String, StageInfo> = std::collections::BTreeMap::new();
    for (key, position, kind) in rows {
        if let Some(kind) = StageKind::parse(&kind) {
            map.insert(
                key.clone(),
                StageInfo {
                    key,
                    position,
                    kind,
                },
            );
        }
    }
    Ok(map.into_values().collect())
}

pub(super) async fn stage_by_key(db: &Db, tenant: Uuid, key: &str) -> ApiResult<StageInfo> {
    effective_stages(db, tenant)
        .await?
        .into_iter()
        .find(|stage| stage.key == key)
        .ok_or_else(|| ApiError::Validation(format!("unknown recruitment stage '{key}'")))
}

pub(super) async fn hired_stage_key(db: &Db, tenant: Uuid) -> ApiResult<String> {
    effective_stages(db, tenant)
        .await?
        .into_iter()
        .find(|stage| stage.kind == StageKind::Hired)
        .map(|stage| stage.key)
        .ok_or(ApiError::Internal)
}

pub(super) async fn list_stages(
    user: AuthUser,
    Extension(db): Extension<Db>,
) -> ApiResult<Json<ApiResponse<Vec<StageRow>>>> {
    require(&user, "recruitment.view")?;
    let rows = sqlx::query_as::<_, StageRow>(
        r#"SELECT DISTINCT ON (key) key, label, position, kind
           FROM recruit.stages
           WHERE tenant_id IS NULL OR tenant_id = $1
           ORDER BY key, tenant_id NULLS LAST"#,
    )
    .bind(user.tenant_id())
    .fetch_all(&db)
    .await
    .map_err(map_db_error)?;
    Ok(Json(ApiResponse::new(rows)))
}
