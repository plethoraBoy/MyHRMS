use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub(super) struct CreateEmployeeRequest {
    pub employee_number: String,
    pub first_name: String,
    pub middle_name: Option<String>,
    pub last_name: String,
    pub date_of_birth: Option<NaiveDate>,
    pub joining_date: NaiveDate,
    pub employment_type: Option<String>,
    pub designation: String,
    pub company_id: Uuid,
    pub department_id: Option<Uuid>,
    pub manager_id: Option<Uuid>,
    pub account_email: Option<String>,
    pub account_password: Option<String>,
    pub account_roles: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatusRequest {
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct UpdateEmployeeRequest {
    pub first_name: Option<String>,
    pub middle_name: Option<String>,
    pub last_name: Option<String>,
    pub date_of_birth: Option<NaiveDate>,
    pub employment_type: Option<String>,
    pub designation: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct SeparationRequest {
    pub reason: Option<String>,
    pub separation_date: Option<NaiveDate>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct HistoryRow {
    pub id: Uuid,
    pub change_type: String,
    pub snapshot: serde_json::Value,
    pub effective_from: NaiveDate,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct EmployeeDocumentRow {
    pub id: Uuid,
    pub name: String,
    pub category: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub current_version: i32,
    pub owner_employee_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct TransferRequest {
    pub department_id: Option<Uuid>,
    pub company_id: Option<Uuid>,
    pub manager_id: Option<Uuid>,
    pub effective_from: NaiveDate,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeQuery {
    pub status: Option<String>,
    pub department_id: Option<Uuid>,
    pub search: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct StatusBucket {
    pub status: String,
    pub count: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct DepartmentBucket {
    pub department_id: Option<Uuid>,
    pub count: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct MonthBucket {
    pub month: String,
    pub joiners: i64,
    pub headcount: i64,
}

#[derive(Debug, Serialize)]
pub(super) struct WorkforceAnalytics {
    pub total: i64,
    pub new_joiners: i64,
    pub by_status: Vec<StatusBucket>,
    pub by_department: Vec<DepartmentBucket>,
    pub monthly: Vec<MonthBucket>,
}

#[derive(Debug, Deserialize)]
pub(super) struct InternalTenant {
    pub tenant_id: Uuid,
}

#[derive(Debug, Serialize, FromRow, Clone)]
pub(super) struct Employee {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub user_id: Option<Uuid>,
    pub employee_number: String,
    pub first_name: String,
    pub middle_name: Option<String>,
    pub last_name: String,
    pub date_of_birth: Option<NaiveDate>,
    pub joining_date: NaiveDate,
    pub employment_type: String,
    pub status: String,
    pub designation: String,
    pub company_id: Uuid,
    pub department_id: Option<Uuid>,
    pub manager_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}
