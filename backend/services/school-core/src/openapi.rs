use axum::Json;
use serde_json::json;

pub async fn serve() -> Json<serde_json::Value> {
    Json(json!({
        "openapi": "3.0.3",
        "info": {
            "title": "MyHRMS School Core API",
            "version": "1.0.0",
            "description": "Institutions, academic years, terms, classes, and sections for School Health."
        },
        "servers": [{"url": "/"}],
        "components": {
            "securitySchemes": {
                "bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
            },
            "schemas": {
                "Institution": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "format": "uuid"},
                        "tenant_id": {"type": "string", "format": "uuid"},
                        "name": {"type": "string"},
                        "code": {"type": "string"},
                        "status": {"type": "string", "enum": ["active", "suspended", "archived"]},
                        "address_line": {"type": "string"},
                        "city": {"type": "string"},
                        "state": {"type": "string"},
                        "postal_code": {"type": "string"},
                        "country_code": {"type": "string"},
                        "phone": {"type": "string"},
                        "email": {"type": "string"},
                        "website": {"type": "string"},
                        "configuration": {"type": "object"},
                        "created_at": {"type": "string", "format": "date-time"},
                        "updated_at": {"type": "string", "format": "date-time"},
                        "archived_at": {"type": "string", "format": "date-time", "nullable": true}
                    }
                },
                "CreateInstitution": {
                    "type": "object",
                    "required": ["name", "code"],
                    "properties": {
                        "name": {"type": "string"},
                        "code": {"type": "string"},
                        "address_line": {"type": "string"},
                        "city": {"type": "string"},
                        "state": {"type": "string"},
                        "postal_code": {"type": "string"},
                        "country_code": {"type": "string"},
                        "phone": {"type": "string"},
                        "email": {"type": "string"},
                        "website": {"type": "string"},
                        "configuration": {"type": "object"}
                    }
                },
                "AcademicYear": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "format": "uuid"},
                        "tenant_id": {"type": "string", "format": "uuid"},
                        "institution_id": {"type": "string", "format": "uuid"},
                        "name": {"type": "string"},
                        "code": {"type": "string"},
                        "start_date": {"type": "string", "format": "date"},
                        "end_date": {"type": "string", "format": "date"},
                        "is_active": {"type": "boolean"},
                        "status": {"type": "string"},
                        "created_at": {"type": "string", "format": "date-time"},
                        "updated_at": {"type": "string", "format": "date-time"}
                    }
                },
                "CreateAcademicYear": {
                    "type": "object",
                    "required": ["name", "code", "start_date", "end_date"],
                    "properties": {
                        "name": {"type": "string"},
                        "code": {"type": "string"},
                        "start_date": {"type": "string", "format": "date"},
                        "end_date": {"type": "string", "format": "date"},
                        "is_active": {"type": "boolean"},
                        "status": {"type": "string"}
                    }
                },
                "Class": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "format": "uuid"},
                        "tenant_id": {"type": "string", "format": "uuid"},
                        "institution_id": {"type": "string", "format": "uuid"},
                        "name": {"type": "string"},
                        "code": {"type": "string"},
                        "level": {"type": "integer"},
                        "is_active": {"type": "boolean"},
                        "created_at": {"type": "string", "format": "date-time"},
                        "updated_at": {"type": "string", "format": "date-time"}
                    }
                },
                "Section": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "format": "uuid"},
                        "tenant_id": {"type": "string", "format": "uuid"},
                        "class_id": {"type": "string", "format": "uuid"},
                        "name": {"type": "string"},
                        "code": {"type": "string"},
                        "is_active": {"type": "boolean"},
                        "created_at": {"type": "string", "format": "date-time"},
                        "updated_at": {"type": "string", "format": "date-time"}
                    }
                },
                "Error": {
                    "type": "object",
                    "properties": {
                        "error": {
                            "type": "object",
                            "properties": {
                                "code": {"type": "string"},
                                "message": {"type": "string"}
                            }
                        }
                    }
                }
            }
        },
        "security": [{"bearerAuth": []}],
        "paths": {
            "/api/v1/schools": {
                "get": {
                    "summary": "List institutions",
                    "security": [{"bearerAuth": []}],
                    "parameters": [
                        {"$ref": "#/components/parameters/Page"},
                        {"$ref": "#/components/parameters/PerPage"},
                        {"name": "status", "in": "query", "schema": {"type": "string"}, "description": "Filter by status"},
                        {"name": "search", "in": "query", "schema": {"type": "string"}, "description": "Search by name or code"}
                    ],
                    "responses": {"200": {"description": "Paginated list of institutions"}}
                },
                "post": {
                    "summary": "Create institution",
                    "security": [{"bearerAuth": []}],
                    "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/CreateInstitution"}}}},
                    "responses": {"201": {"description": "Institution created"}, "409": {"$ref": "#/components/responses/Conflict"}, "422": {"$ref": "#/components/responses/ValidationError"}}
                }
            },
            "/api/v1/schools/{id}": {
                "get": {
                    "summary": "Get institution",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Institution details"}, "404": {"$ref": "#/components/responses/NotFound"}}
                },
                "patch": {
                    "summary": "Update institution",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}},
                    "responses": {"200": {"description": "Institution updated"}, "404": {"$ref": "#/components/responses/NotFound"}}
                },
                "delete": {
                    "summary": "Archive institution",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Institution archived"}, "404": {"$ref": "#/components/responses/NotFound"}}
                }
            },
            "/api/v1/schools/{institution_id}/academic-years": {
                "get": {
                    "summary": "List academic years for an institution",
                    "security": [{"bearerAuth": []}],
                    "parameters": [
                        {"name": "institution_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}},
                        {"$ref": "#/components/parameters/Page"},
                        {"$ref": "#/components/parameters/PerPage"}
                    ],
                    "responses": {"200": {"description": "Paginated list of academic years"}}
                },
                "post": {
                    "summary": "Create academic year",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "institution_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/CreateAcademicYear"}}}},
                    "responses": {"201": {"description": "Academic year created"}}
                }
            },
            "/api/v1/academic-years/{id}": {
                "get": {
                    "summary": "Get academic year",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Academic year details"}}
                },
                "patch": {
                    "summary": "Update academic year",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Academic year updated"}}
                }
            },
            "/api/v1/academic-years/{id}/activate": {
                "post": {
                    "summary": "Activate academic year",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Academic year activated"}}
                }
            },
            "/api/v1/schools/{institution_id}/classes": {
                "get": {
                    "summary": "List classes",
                    "security": [{"bearerAuth": []}],
                    "parameters": [
                        {"name": "institution_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}},
                        {"$ref": "#/components/parameters/Page"},
                        {"$ref": "#/components/parameters/PerPage"}
                    ],
                    "responses": {"200": {"description": "Paginated list of classes"}}
                },
                "post": {
                    "summary": "Create class",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "institution_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}},
                    "responses": {"201": {"description": "Class created"}}
                }
            },
            "/api/v1/classes/{id}": {
                "get": {
                    "summary": "Get class",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Class details"}}
                },
                "patch": {
                    "summary": "Update class",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Class updated"}}
                }
            },
            "/api/v1/classes/{class_id}/sections": {
                "get": {
                    "summary": "List sections for a class",
                    "security": [{"bearerAuth": []}],
                    "parameters": [
                        {"name": "class_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}},
                        {"$ref": "#/components/parameters/Page"},
                        {"$ref": "#/components/parameters/PerPage"}
                    ],
                    "responses": {"200": {"description": "Paginated list of sections"}}
                },
                "post": {
                    "summary": "Create section",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "class_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}},
                    "responses": {"201": {"description": "Section created"}}
                }
            },
            "/api/v1/sections/{id}": {
                "patch": {
                    "summary": "Update section",
                    "security": [{"bearerAuth": []}],
                    "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}],
                    "responses": {"200": {"description": "Section updated"}}
                }
            }
        },
        "parameters": {
            "Page": {"name": "page", "in": "query", "schema": {"type": "integer", "minimum": 1, "default": 1}},
            "PerPage": {"name": "per_page", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50}}
        },
        "responses": {
            "NotFound": {"description": "Resource not found", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}},
            "Conflict": {"description": "Conflict", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}},
            "ValidationError": {"description": "Validation error", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}}
        }
    }))
}
