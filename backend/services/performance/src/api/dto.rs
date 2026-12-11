use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CycleRow {
    pub id: Uuid,
    pub name: String,
    pub period_start: NaiveDate,
    pub period_end: NaiveDate,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CompetencyRow {
    pub id: Uuid,
    pub name: String,
    pub description: String,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct GoalRow {
    pub id: Uuid,
    pub cycle_id: Option<Uuid>,
    pub employee_id: Uuid,
    pub title: String,
    pub description: String,
    pub category: String,
    pub weight: Decimal,
    pub progress: Decimal,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ReviewRow {
    pub id: Uuid,
    pub cycle_id: Uuid,
    pub employee_id: Uuid,
    pub reviewer_id: Option<Uuid>,
    pub self_assessment: Option<String>,
    pub manager_assessment: Option<String>,
    pub rating: Option<Decimal>,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct FeedbackRow {
    pub id: Uuid,
    pub review_id: Uuid,
    pub author_id: Uuid,
    pub kind: String,
    pub comment: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CycleCreate {
    pub name: String,
    pub period_start: NaiveDate,
    pub period_end: NaiveDate,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusChange {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct CompetencyCreate {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GoalCreate {
    pub cycle_id: Option<Uuid>,
    pub employee_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub category: Option<String>,
    pub weight: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
pub(super) struct GoalUpdate {
    pub progress: Option<Decimal>,
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ReviewCreate {
    pub cycle_id: Uuid,
    pub employee_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub(super) struct SelfAssessment {
    pub self_assessment: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ManagerAssessment {
    pub manager_assessment: String,
    pub rating: Decimal,
}

#[derive(Debug, Deserialize)]
pub(super) struct FeedbackCreate {
    pub kind: Option<String>,
    pub comment: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct CompetencyRating {
    pub competency_id: Uuid,
    pub rating: Decimal,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub employee_id: Option<Uuid>,
    pub cycle_id: Option<Uuid>,
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
}
