use axum::Json;
use serde_json::json;

pub async fn serve() -> Json<serde_json::Value> {
    Json(json!({
        "openapi": "3.0.3",
        "info": {
            "title": "MyHRMS School Health API",
            "version": "1.0.0",
            "description": "Health camps, assessments, OP cases, complaints, and followups for School Health."
        },
        "servers": [{"url": "/"}],
        "components": {
            "securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}},
            "schemas": {
                "HealthCamp": {"type": "object"},
                "CampParticipant": {"type": "object"},
                "AssessmentType": {"type": "object"},
                "AssessmentTemplate": {"type": "object"},
                "HealthAssessment": {"type": "object"},
                "StudentHealthRecord": {"type": "object"},
                "OPCase": {"type": "object"},
                "ComplaintCategory": {"type": "object"},
                "HealthFollowup": {"type": "object"},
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
            "/api/v1/health/camps": {
                "get": {"summary": "List health camps", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of health camps"}}},
                "post": {"summary": "Create health camp", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Health camp created"}}}
            },
            "/api/v1/health/camps/{id}": {
                "get": {"summary": "Get health camp", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Health camp details"}}},
                "patch": {"summary": "Update health camp", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Health camp updated"}}}
            },
            "/api/v1/health/camps/{id}/students": {
                "post": {"summary": "Add students to camp", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Students added"}}}
            },
            "/api/v1/health/camps/{id}/complete": {
                "post": {"summary": "Complete health camp", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Camp completed"}}}
            },
            "/api/v1/health/assessments": {
                "get": {"summary": "List assessments", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of assessments"}}},
                "post": {"summary": "Create assessment", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Assessment created"}}}
            },
            "/api/v1/health/assessments/{id}": {
                "get": {"summary": "Get assessment", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Assessment details"}}},
                "patch": {"summary": "Update assessment", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Assessment updated"}}}
            },
            "/api/v1/health/assessments/{id}/publish": {
                "post": {"summary": "Publish assessment", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Assessment published"}}}
            },
            "/api/v1/students/{student_id}/assessments": {
                "get": {"summary": "List student assessments", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "List of assessments"}}}
            },
            "/api/v1/students/{student_id}/health-records": {
                "get": {"summary": "Get student health record", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Health record"}}}
            },
            "/api/v1/health/students/{student_id}/assessments": {
                "get": {"summary": "List student assessments (gateway spelling)", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "List of assessments"}}}
            },
            "/api/v1/health/students/{student_id}/health-records": {
                "get": {"summary": "Get student health record (gateway spelling)", "security": [{"bearerAuth": []}], "parameters": [{"name": "student_id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Health record"}}}
            },
            "/api/v1/health/assessment-types": {
                "get": {"summary": "List assessment types (classes of screening)", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of assessment types"}}},
                "post": {"summary": "Create assessment type", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Assessment type created"}}}
            },
            "/api/v1/health/assessment-templates": {
                "get": {"summary": "List assessment templates", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of templates"}}},
                "post": {"summary": "Create assessment template (records version 1)", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Template created"}}}
            },
            "/api/v1/health/assessment-templates/{id}": {
                "patch": {"summary": "Update template; a fields_schema change mints a new version", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Template updated"}}}
            },
            "/api/v1/health/op-cases": {
                "get": {"summary": "List OP cases", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of OP cases"}}},
                "post": {"summary": "Create OP case", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "OP case created"}}}
            },
            "/api/v1/health/op-cases/{id}": {
                "get": {"summary": "Get OP case", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "OP case details"}}},
                "patch": {"summary": "Update OP case", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "OP case updated"}}}
            },
            "/api/v1/health/op-cases/{id}/close": {
                "post": {"summary": "Close OP case", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "OP case closed"}}}
            },
            "/api/v1/health/complaints": {
                "get": {"summary": "List complaint categories", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of complaints"}}},
                "post": {"summary": "Create complaint category", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Complaint category created"}}}
            },
            "/api/v1/health/complaints/{id}": {
                "patch": {"summary": "Update complaint category", "security": [{"bearerAuth": []}], "parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string", "format": "uuid"}}], "responses": {"200": {"description": "Complaint updated"}}}
            },
            "/api/v1/health/followups": {
                "get": {"summary": "List followups", "security": [{"bearerAuth": []}], "responses": {"200": {"description": "List of followups"}}},
                "post": {"summary": "Create followup", "security": [{"bearerAuth": []}], "requestBody": {"required": true, "content": {"application/json": {"schema": {"type": "object"}}}}, "responses": {"201": {"description": "Followup created"}}}
            }
        },
        "parameters": {
            "Page": {"name": "page", "in": "query", "schema": {"type": "integer", "minimum": 1, "default": 1}},
            "PerPage": {"name": "per_page", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50}}
        }
    }))
}
