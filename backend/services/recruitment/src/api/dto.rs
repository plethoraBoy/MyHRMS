use chrono::{DateTime, Utc};
use hrms_common::PageRequest;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct StageRow {
    pub key: String,
    pub label: String,
    pub position: i32,
    pub kind: String,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct RequisitionRow {
    pub id: Uuid,
    pub company_id: Uuid,
    pub department_id: Option<Uuid>,
    pub title: String,
    pub description: String,
    pub employment_type: String,
    pub openings: i32,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CandidateRow {
    pub id: Uuid,
    pub first_name: String,
    pub last_name: String,
    pub email: String,
    pub phone: Option<String>,
    pub source: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ApplicationRow {
    pub id: Uuid,
    pub requisition_id: Uuid,
    pub candidate_id: Uuid,
    pub stage: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct InterviewRow {
    pub id: Uuid,
    pub application_id: Uuid,
    pub scheduled_at: DateTime<Utc>,
    pub mode: String,
    pub interviewer_id: Option<Uuid>,
    pub feedback: Option<String>,
    pub rating: Option<i32>,
    pub outcome: String,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct OfferRow {
    pub id: Uuid,
    pub application_id: Uuid,
    pub position_title: String,
    pub salary_amount: Decimal,
    pub currency: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RequisitionCreate {
    pub company_id: Uuid,
    pub department_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub employment_type: Option<String>,
    pub openings: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusChange {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct CandidateCreate {
    pub first_name: String,
    pub last_name: String,
    pub email: String,
    pub phone: Option<String>,
    pub source: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApplicationCreate {
    pub requisition_id: Uuid,
    pub candidate_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub(super) struct StageChange {
    pub stage: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct InterviewCreate {
    pub scheduled_at: DateTime<Utc>,
    pub mode: Option<String>,
    pub interviewer_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Feedback {
    pub feedback: String,
    pub rating: i32,
    pub outcome: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct OfferCreate {
    pub position_title: String,
    pub salary_amount: Decimal,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub requisition_id: Option<Uuid>,
    pub stage: Option<String>,
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}
