use chrono::{DateTime, Utc};
use hrms_common::PageRequest;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CategoryRow {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct TicketRow {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub category_id: Option<Uuid>,
    pub subject: String,
    pub description: String,
    pub priority: String,
    pub status: String,
    pub assignee_user_id: Option<Uuid>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub closed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CommentRow {
    pub id: Uuid,
    pub author_user_id: Uuid,
    pub body: String,
    pub is_internal: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CategoryCreate {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TicketCreate {
    pub subject: String,
    pub description: Option<String>,
    pub category_id: Option<Uuid>,
    pub priority: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusBody {
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AssignBody {
    pub assignee_user_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CommentCreate {
    pub body: String,
    pub is_internal: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub status: Option<String>,
    pub priority: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
}
