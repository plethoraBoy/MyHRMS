//! OpenAPI documents for this service, generated from the axum routers by
//! `scripts/api_inventory.py` and embedded at compile time. The organization
//! document covers every route; the platform document covers the
//! `/api/v1/platform/*` subset served to the control plane.

static SPEC: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
static PLATFORM_SPEC: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();

pub async fn serve() -> axum::Json<serde_json::Value> {
    axum::Json(
        SPEC.get_or_init(|| {
            serde_json::from_str(include_str!("../openapi/organization.openapi.json"))
                .expect("embedded OpenAPI document must be valid JSON")
        })
        .clone(),
    )
}

pub async fn serve_platform() -> axum::Json<serde_json::Value> {
    axum::Json(
        PLATFORM_SPEC
            .get_or_init(|| {
                serde_json::from_str(include_str!("../openapi/platform.openapi.json"))
                    .expect("embedded OpenAPI document must be valid JSON")
            })
            .clone(),
    )
}
