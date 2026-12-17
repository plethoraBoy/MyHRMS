//! OpenAPI document for this service, generated from the axum router by
//! `scripts/api_inventory.py` and embedded at compile time. Regenerate with
//! `python scripts/api_inventory.py --write` after changing any route.

static SPEC: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();

pub async fn serve() -> axum::Json<serde_json::Value> {
    axum::Json(
        SPEC.get_or_init(|| {
            serde_json::from_str(include_str!("../openapi/school-reporting.openapi.json"))
                .expect("embedded OpenAPI document must be valid JSON")
        })
        .clone(),
    )
}
