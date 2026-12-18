use chrono::{DateTime, NaiveDate, NaiveTime, Utc};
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

/// Check-in result: the stored record plus what the effective shift meant for
/// it (late minutes after grace, and the shift that produced them, if any).
#[derive(Debug, Serialize)]
pub(super) struct CheckInResponse {
    #[serde(flatten)]
    pub record: AttendanceRecord,
    pub late_minutes: i64,
    pub shift_id: Option<Uuid>,
}

/// Database row for a shift; times are mapped to HH:MM in `Shift`.
#[derive(Debug, FromRow)]
pub(super) struct ShiftRow {
    pub id: Uuid,
    pub name: String,
    pub code: String,
    pub start_time: NaiveTime,
    pub end_time: NaiveTime,
    pub grace_minutes: i32,
    pub half_day_minutes: i32,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub(super) struct Shift {
    pub id: Uuid,
    pub name: String,
    pub code: String,
    pub start_time: String,
    pub end_time: String,
    pub grace_minutes: i32,
    pub half_day_minutes: i32,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<ShiftRow> for Shift {
    fn from(row: ShiftRow) -> Self {
        Self {
            id: row.id,
            name: row.name,
            code: row.code,
            start_time: row.start_time.format("%H:%M").to_string(),
            end_time: row.end_time.format("%H:%M").to_string(),
            grace_minutes: row.grace_minutes,
            half_day_minutes: row.half_day_minutes,
            is_active: row.is_active,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub(super) struct ShiftCreate {
    pub name: String,
    pub code: String,
    pub start_time: String,
    pub end_time: String,
    pub grace_minutes: Option<i32>,
    pub half_day_minutes: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ShiftUpdate {
    pub name: Option<String>,
    pub code: Option<String>,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    pub grace_minutes: Option<i32>,
    pub half_day_minutes: Option<i32>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ShiftAssignment {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub shift_id: Uuid,
    pub effective_from: NaiveDate,
    pub effective_to: Option<NaiveDate>,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ShiftAssignmentCreate {
    pub employee_id: Uuid,
    pub shift_id: Uuid,
    pub effective_from: NaiveDate,
    pub effective_to: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct AssignmentListQuery {
    pub employee_id: Option<Uuid>,
    #[serde(flatten)]
    pub page: PageRequest,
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
