use axum::Json;
use serde_json::json;

pub async fn serve() -> Json<serde_json::Value> {
    Json(json!({
        "openapi": "3.0.3",
        "info": {
            "title": "MyHRMS School Pharmacy API",
            "version": "1.0.0",
            "description": "Medicine catalogue, batch tracking, and stock management for School Health."
        },
        "servers": [{"url": "/"}],
        "components": {
            "securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}},
            "schemas": {
                "Medicine": {"type": "object"},
                "MedicineCategory": {"type": "object"},
                "MedicineBatch": {"type": "object"},
                "InventoryLocation": {"type": "object"},
                "StockBalance": {"type": "object"},
                "StockTransaction": {"type": "object"},
                "StockReceipt": {"type": "object"},
                "StockIssue": {"type": "object"},
                "StockAdjustment": {"type": "object"},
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
            "/api/v1/pharmacy/medicines": {
                "get": {"summary": "List medicines", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of medicines"}}},
                "post": {"summary": "Create medicine", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Medicine created"}}}
            },
            "/api/v1/pharmacy/medicines/{id}": {
                "get": {"summary": "Get medicine", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Medicine details"}}},
                "patch": {"summary": "Update medicine", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Medicine updated"}}}
            },
            "/api/v1/pharmacy/medicines/{id}/batches": {
                "get": {"summary": "List batches", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "List of batches"}}},
                "post": {"summary": "Create batch", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"201": {"description": "Batch created"}}}
            },
            "/api/v1/pharmacy/medicines/categories": {
                "get": {"summary": "List categories", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of categories"}}},
                "post": {"summary": "Create category", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Category created"}}}
            },
            "/api/v1/pharmacy/inventory-locations": {
                "get": {"summary": "List locations", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of locations"}}},
                "post": {"summary": "Create location", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Location created"}}}
            },
            "/api/v1/pharmacy/stock": {
                "get": {"summary": "List stock balances", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of stock balances"}}}
            },
            "/api/v1/pharmacy/stock/transactions": {
                "get": {"summary": "List stock transactions", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of transactions"}}}
            },
            "/api/v1/pharmacy/stock/receipts": {
                "post": {"summary": "Receive stock", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Stock received"}}}
            },
            "/api/v1/pharmacy/stock/issues": {
                "post": {"summary": "Issue stock", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Stock issued"}}}
            },
            "/api/v1/pharmacy/stock/adjustments": {
                "post": {"summary": "Adjust stock", "security": [{"bearerAuth": []}], "responses": {"201": {"description": "Stock adjusted"}}}
            },
            "/api/v1/pharmacy/stock/low-stock": {
                "get": {"summary": "Low stock alerts", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Low stock items"}}}
            },
            "/api/v1/pharmacy/stock/expiry": {
                "get": {"summary": "Expiry alerts", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "Expiring batches"}}}
            }
        },
        "parameters": {
            "Page": {"name": "page", "in": "query", "schema": {"type": "integer", "minimum": 1, "default": 1}},
            "PerPage": {"name": "per_page", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50}}
        }
    }))
}
