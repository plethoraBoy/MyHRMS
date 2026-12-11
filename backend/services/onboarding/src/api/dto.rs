use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct TemplateRow {
    pub id: Uuid,
    pub kind: String,
    pub name: String,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub task_count: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CaseRow {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub template_id: Option<Uuid>,
    pub kind: String,
    pub status: String,
    pub start_date: NaiveDate,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub total_tasks: i64,
    pub done_tasks: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct TaskRow {
    pub id: Uuid,
    pub case_id: Uuid,
    pub title: String,
    pub description: String,
    pub due_date: Option<NaiveDate>,
    pub assignee_user_id: Option<Uuid>,
    pub status: String,
    pub is_required: bool,
    pub position: i32,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub(super) struct CaseDetail {
    pub case: CaseRow,
    pub tasks: Vec<TaskRow>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TemplateTaskCreate {
    pub title: String,
    pub description: Option<String>,
    pub offset_days: Option<i32>,
    pub is_required: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TemplateCreate {
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub tasks: Vec<TemplateTaskCreate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CaseCreate {
    pub employee_id: Uuid,
    pub template_id: Uuid,
    pub start_date: NaiveDate,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusBody {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub kind: Option<String>,
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
}
