use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CategoryRow {
    pub id: Uuid,
    pub name: String,
    pub max_amount_per_item: Option<Decimal>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ClaimRow {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub title: String,
    pub currency: String,
    pub total_amount: Decimal,
    pub status: String,
    pub submitted_at: Option<DateTime<Utc>>,
    pub decided_by: Option<Uuid>,
    pub decided_at: Option<DateTime<Utc>>,
    pub decision_note: Option<String>,
    pub reimbursed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ItemRow {
    pub id: Uuid,
    pub category_id: Uuid,
    pub expense_date: NaiveDate,
    pub amount: Decimal,
    pub description: String,
    pub receipt_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CategoryCreate {
    pub name: String,
    pub max_amount_per_item: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ItemCreate {
    pub category_id: Uuid,
    pub expense_date: NaiveDate,
    pub amount: Decimal,
    pub description: Option<String>,
    pub receipt_url: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ClaimCreate {
    pub title: String,
    pub currency: Option<String>,
    pub items: Vec<ItemCreate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusBody {
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub employee_id: Option<Uuid>,
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
}
