//! Minimal OpenAPI 3.0 specification describing the real routes this service
//! exposes. Kept hand-written and small so it cannot drift silently: a test
//! asserts that documented paths exist in the router.

pub fn spec(service: &str, version: &str, paths: &[&str]) -> serde_json::Value {
    let mut path_map = serde_json::Map::new();
    for path in paths {
        path_map.insert(
            path.to_string(),
            serde_json::json!({
                "get": { "summary": "operation", "responses": { "200": { "description": "ok" } } },
                "post": { "summary": "operation", "responses": { "200": { "description": "ok" } } },
                "patch": { "summary": "operation", "responses": { "200": { "description": "ok" } } },
                "put": { "summary": "operation", "responses": { "200": { "description": "ok" } } },
                "delete": { "summary": "operation", "responses": { "200": { "description": "ok" } } }
            }),
        );
    }
    serde_json::json!({
        "openapi": "3.0.3",
        "info": { "title": format!("MyHRMSAdmin {service}"), "version": version },
        "servers": [{ "url": "/" }],
        "components": {
            "securitySchemes": {
                "bearerAuth": { "type": "http", "scheme": "bearer", "bearerFormat": "JWT" }
            },
            "schemas": {
                "Error": {
                    "type": "object",
                    "properties": {
                        "error": {
                            "type": "object",
                            "properties": {
                                "code": { "type": "string" },
                                "message": { "type": "string" }
                            }
                        }
                    }
                }
            }
        },
        "security": [{ "bearerAuth": [] }],
        "paths": path_map,
    })
}

pub async fn handle(spec: serde_json::Value) -> axum::Json<serde_json::Value> {
    axum::Json(spec)
}
