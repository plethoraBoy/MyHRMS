use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ProjectRow {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub description: String,
    pub status: String,
    pub owner_employee_id: Option<Uuid>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub budget_amount: Option<Decimal>,
    pub currency: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ProjectCreate {
    pub code: String,
    pub name: String,
    pub description: Option<String>,
    pub owner_employee_id: Option<Uuid>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub budget_amount: Option<Decimal>,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ProjectUpdate {
    pub name: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub owner_employee_id: Option<Uuid>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub budget_amount: Option<Decimal>,
    pub currency: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ProjectQuery {
    pub status: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct MemberRow {
    pub project_id: Uuid,
    pub employee_id: Uuid,
    pub role: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct MemberCreate {
    pub employee_id: Uuid,
    pub role: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct TaskRow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub title: String,
    pub description: String,
    pub status: String,
    pub assignee_employee_id: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TaskCreate {
    pub title: String,
    pub description: Option<String>,
    pub assignee_employee_id: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TaskUpdate {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub assignee_employee_id: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct MilestoneRow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub title: String,
    pub due_date: Option<NaiveDate>,
    pub done: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct MilestoneCreate {
    pub title: String,
    pub due_date: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct MilestoneUpdate {
    pub title: Option<String>,
    pub due_date: Option<NaiveDate>,
    pub done: Option<bool>,
}
