use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub(super) struct AttendanceRecord {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub work_date: NaiveDate,
    pub check_in_at: Option<DateTime<Utc>>,
    pub check_out_at: Option<DateTime<Utc>>,
    pub status: String,
    pub source: String,
    pub worked_minutes: Option<i32>,
    pub notes: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct CorrectionRequest {
    pub id: Uuid,
    pub attendance_id: Uuid,
    pub employee_id: Uuid,
    pub requested_in: Option<DateTime<Utc>>,
    pub requested_out: Option<DateTime<Utc>>,
    pub reason: String,
    pub status: String,
    pub requested_by: Uuid,
    pub decided_by: Option<Uuid>,
    pub decided_at: Option<DateTime<Utc>>,
    pub decision_note: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub(super) struct PolicyResponse {
    pub shift_start: String,
    pub shift_end: String,
    pub grace_minutes: i32,
    pub half_day_minutes: i32,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub employee_id: Option<Uuid>,
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct SummaryQuery {
    pub employee_id: Option<Uuid>,
    /// YYYY-MM, defaults to the current month.
    pub month: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CorrectionListQuery {
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct CorrectionCreate {
    pub requested_in: Option<DateTime<Utc>>,
    pub requested_out: Option<DateTime<Utc>>,
    pub reason: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct DecisionBody {
    pub decision: String,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PolicyUpdate {
    pub shift_start: String,
    pub shift_end: String,
    pub grace_minutes: i32,
    pub half_day_minutes: i32,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct ManagerInfo {
    pub manager_user_id: Option<Uuid>,
}
