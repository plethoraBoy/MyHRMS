use chrono::{DateTime, Utc};
use hrms_common::PageRequest;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub unread: Option<bool>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct Notification {
    pub id: Uuid,
    pub category: String,
    pub title: String,
    pub body: String,
    pub entity_type: Option<String>,
    pub entity_id: Option<Uuid>,
    pub read_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}
