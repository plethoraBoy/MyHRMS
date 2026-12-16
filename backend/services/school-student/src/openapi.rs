use axum::Json;
use serde_json::json;

pub async fn serve() -> Json<serde_json::Value> {
    Json(json!({
        "openapi": "3.0.3",
        "info": {
            "title": "MyHRMS School Student API",
            "version": "1.0.0",
            "description": "Student registration, enrollment, guardians, and bulk import for School Health."
        },
        "servers": [{"url": "/"}],
        "components": {
            "securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}},
            "schemas": {
                "Student": {"type": "object", "properties": {
                    "id": {"type": "string", "format": "uuid"},
                    "tenant_id": {"type": "string", "format": "uuid"},
                    "student_id": {"type": "string"},
                    "first_name": {"type": "string"},
                    "middle_name": {"type": "string", "nullable": true},
                    "last_name": {"type": "string"},
                    "date_of_birth": {"type": "string", "format": "date", "nullable": true},
                    "gender": {"type": "string", "nullable": true},
                    "admission_date": {"type": "string", "format": "date"},
                    "status": {"type": "string"},
                    "institution_id": {"type": "string", "format": "uuid", "nullable": true},
                    "class_id": {"type": "string", "format": "uuid", "nullable": true},
                    "section_id": {"type": "string", "format": "uuid", "nullable": true},
                    "academic_year_id": {"type": "string", "format": "uuid", "nullable": true},
                    "guardian_primary_name": {"type": "string", "nullable": true},
                    "guardian_primary_phone": {"type": "string", "nullable": true},
                    "guardian_primary_email": {"type": "string", "nullable": true},
                    "medical_alerts": {"type": "string", "nullable": true},
                    "created_at": {"type": "string", "format": "date-time"},
                    "updated_at": {"type": "string", "format": "date-time"},
                    "archived_at": {"type": "string", "format": "date-time", "nullable": true}
                }},
                "Guardian": {"type": "object", "properties": {
                    "id": {"type": "string", "format": "uuid"},
                    "tenant_id": {"type": "string", "format": "uuid"},
                    "student_id_ref": {"type": "string", "format": "uuid"},
                    "name": {"type": "string"},
                    "relationship": {"type": "string"},
                    "phone": {"type": "string", "nullable": true},
                    "email": {"type": "string", "nullable": true},
                    "address": {"type": "string", "nullable": true},
                    "is_primary": {"type": "boolean"},
                    "can_pick_up": {"type": "boolean"},
                    "created_at": {"type": "string", "format": "date-time"},
                    "updated_at": {"type": "string", "format": "date-time"}
                }},
                "Enrollment": {"type": "object", "properties": {
                    "id": {"type": "string", "format": "uuid"},
                    "tenant_id": {"type": "string", "format": "uuid"},
                    "student_id_ref": {"type": "string", "format": "uuid"},
                    "academic_year_id": {"type": "string", "format": "uuid"},
                    "class_id": {"type": "string", "format": "uuid", "nullable": true},
                    "section_id": {"type": "string", "format": "uuid", "nullable": true},
                    "enrolled_from": {"type": "string", "format": "date"},
                    "enrolled_to": {"type": "string", "format": "date", "nullable": true},
                    "status": {"type": "string"},
                    "created_at": {"type": "string", "format": "date-time"}
                }},
                "ImportJob": {"type": "object", "properties": {
                    "id": {"type": "string", "format": "uuid"},
                    "tenant_id": {"type": "string", "format": "uuid"},
                    "file_name": {"type": "string"},
                    "status": {"type": "string"},
                    "total_rows": {"type": "integer"},
                    "valid_rows": {"type": "integer"},
                    "error_rows": {"type": "integer"},
                    "created_by": {"type": "string", "format": "uuid"},
                    "created_at": {"type": "string", "format": "date-time"},
                    "completed_at": {"type": "string", "format": "date-time", "nullable": true}
                }},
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
            "/api/v1/students": {
                "get": {"summary": "List students", "security": [{"bearerAuth": []}], "parameters": [
                    {"$ref": "#/components/parameters/Page"}, {"$ref": "#/components/parameters/PerPage"},
                    {"name": "status", "in": "query", "schema": {"type": "string"}},
                    {"name": "institution_id", "in": "query", "schema": {"type": "string", "format": "uuid"}},
                    {"name": "search", "in": "query", "schema": {"type": "string"}}
                ], "responses": {"200": {"description": "Paginated list of students"}}},
                "post": {"summary": "Create student", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Student created"}}}
            },
            "/api/v1/students/{id}": {
                "get": {"summary": "Get student", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Student details"}}},
                "patch": {"summary": "Update student", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Student updated"}}}
            },
            "/api/v1/students/{id}/archive": {
                "post": {"summary": "Archive student", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Student archived"}}}
            },
            "/api/v1/students/{student_id}/enrollments": {
                "get": {"summary": "List enrollments", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "List of enrollments"}}},
                "post": {"summary": "Create enrollment", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Enrollment created"}}}
            },
            "/api/v1/students/{student_id}/guardians": {
                "get": {"summary": "List guardians", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "List of guardians"}}},
                "post": {"summary": "Create guardian", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Guardian created"}}}
            },
            "/api/v1/students/{student_id}/guardians/{guardian_id}": {
                "patch": {"summary": "Update guardian", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}, {"name": "guardian_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Guardian updated"}}}
            },
            "/api/v1/students/imports": {
                "get": {"summary": "List import jobs", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of import jobs"}}},
                "post": {"summary": "Create import job", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Import job created"}}}
            },
            "/api/v1/students/imports/{id}": {
                "get": {"summary": "Get import job", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Import job details"}}}
            },
            "/api/v1/students/imports/{id}/errors": {
                "get": {"summary": "Get import errors", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Import errors"}}}
            },
            "/api/v1/students/imports/{id}/confirm": {
                "post": {"summary": "Confirm import", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Import confirmed"}}}
            }
        },
        "parameters": {
            "Page": {"name": "page", "in": "query", "schema": {"type": "integer", "minimum": 1, "default": 1}},
            "PerPage": {"name": "per_page", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50}}
        }
    }))
}
