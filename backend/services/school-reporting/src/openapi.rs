use axum::Json;
use serde_json::json;

pub async fn serve() -> Json<serde_json::Value> {
    Json(json!({
        "openapi": "3.0.3",
        "info": {
            "title": "MyHRMS School Reporting API",
            "version": "1.0.0",
            "description": "Dashboard aggregates, institution/health-room/health-camp/medicine reports, and exports for School Health."
        },
        "servers": [{"url": "/"}],
        "components": {
            "securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}},
            "schemas": {
                "DashboardAggregate": {"type": "object"},
                "ExportJob": {"type": "object"},
                "Error": {"type": "object", "properties": {
                    "error": {"type": "object", "properties": {
                        "code": {"type": "string"},
                        "message": {"type": "string"}
                    }}
                }}
            }
        },
        "security": [{"bearerAuth": []}],
        "paths": {
            "/api/v1/reports/dashboard": {
                "get": {"summary": "Dashboard aggregates", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Dashboard data"}}}
            },
            "/api/v1/reports/institution-types": {
                "get": {"summary": "Institution overview report", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Institution overview"}}}
            },
            "/api/v1/reports/health-room": {
                "get": {"summary": "Health room report", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Health room report"}}}
            },
            "/api/v1/reports/health-camps": {
                "get": {"summary": "Health camp report", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Health camp report"}}}
            },
            "/api/v1/reports/medicines": {
                "get": {"summary": "Medicine report", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Medicine report"}}}
            },
            "/api/v1/reports/exports": {
                "get": {"summary": "List exports", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of exports"}}},
                "post": {"summary": "Create export", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Export started"}}}
            },
            "/api/v1/reports/exports/{id}": {
                "get": {"summary": "Get export status", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Export status"}}}
            }
        },
        "parameters": {
            "Page": {"name": "page", "in": "query", "schema": {"type": "integer", "minimum": 1, "default": 1}},
            "PerPage": {"name": "per_page", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50}}
        }
    }))
}
