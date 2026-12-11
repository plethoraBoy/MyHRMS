use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ProgramRow {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CourseRow {
    pub id: Uuid,
    pub program_id: Option<Uuid>,
    pub title: String,
    pub description: String,
    pub category: String,
    pub duration_minutes: i32,
    pub is_mandatory: bool,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SessionRow {
    pub id: Uuid,
    pub course_id: Uuid,
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    pub location: String,
    pub facilitator: Option<String>,
    pub capacity: i32,
    pub enrolled_count: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct EnrollmentRow {
    pub id: Uuid,
    pub session_id: Uuid,
    pub employee_id: Uuid,
    pub status: String,
    pub score: Option<Decimal>,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CertificationRow {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub name: String,
    pub issuer: String,
    pub issued_on: NaiveDate,
    pub expires_on: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ProgramCreate {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CourseCreate {
    pub program_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub category: Option<String>,
    pub duration_minutes: Option<i32>,
    pub is_mandatory: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SessionCreate {
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    pub location: Option<String>,
    pub facilitator: Option<String>,
    pub capacity: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusUpdate {
    pub status: String,
    pub score: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CertificationCreate {
    pub employee_id: Uuid,
    pub name: String,
    pub issuer: Option<String>,
    pub issued_on: NaiveDate,
    pub expires_on: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub course_id: Option<Uuid>,
    pub employee_id: Option<Uuid>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
}
