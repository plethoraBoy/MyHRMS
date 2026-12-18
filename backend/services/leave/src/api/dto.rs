use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub(super) struct ApplyRequest {
    pub leave_type_id: Uuid,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub reason: String,
    /// Half day: only valid for a single calendar day; counts 0.5 working day.
    #[serde(default)]
    pub half_day: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DecisionRequest {
    pub decision: String,
    pub comment: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct BalanceQuery {
    pub year: Option<i32>,
    pub employee_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ApplicationQuery {
    pub status: Option<String>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Deserialize)]
pub(super) struct EmployeeInfo {
    pub id: Uuid,
    pub status: String,
    /// Present on the employee service's internal payloads; absent in older
    /// stubs, hence defaulted. Used to pro-rate a first-year opening balance.
    #[serde(default)]
    pub joining_date: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ManagerInfo {
    pub manager_user_id: Option<Uuid>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct LeaveType {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub accrual_per_year: Decimal,
    pub requires_approval: bool,
    pub carry_forward_max_days: Option<Decimal>,
}

#[derive(Debug, Deserialize)]
pub(super) struct HolidayQuery {
    pub year: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub(super) struct CreateHolidayRequest {
    pub holiday_date: NaiveDate,
    pub name: String,
    pub country_code: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct Holiday {
    pub id: Uuid,
    pub holiday_date: NaiveDate,
    pub name: String,
    pub country_code: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct BalanceAdjustmentRequest {
    pub employee_id: Uuid,
    pub leave_type_id: Uuid,
    pub year: i32,
    pub delta_days: Decimal,
    pub reason: String,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct LeaveBalance {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub leave_type_id: Uuid,
    pub year: i32,
    pub balance_days: Decimal,
}

#[derive(Debug, Deserialize)]
pub(super) struct EncashmentRequest {
    pub employee_id: Uuid,
    pub leave_type_id: Uuid,
    pub year: i32,
    pub days: Decimal,
    pub amount_per_day: Option<Decimal>,
    pub payroll_reference: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(super) struct EncashmentQuery {
    pub year: Option<i32>,
    pub employee_id: Option<Uuid>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct LeaveEncashment {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub leave_type_id: Uuid,
    pub year: i32,
    pub days: Decimal,
    pub amount_per_day: Option<Decimal>,
    pub amount: Option<Decimal>,
    pub payroll_reference: Option<String>,
    pub notes: Option<String>,
    pub encashed_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct LeaveApplication {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub employee_id: Uuid,
    pub leave_type_id: Uuid,
    pub start_date: NaiveDate,
    pub end_date: NaiveDate,
    pub days: Decimal,
    pub half_day: bool,
    pub reason: String,
    pub status: String,
    pub requested_by: Uuid,
    pub decided_by: Option<Uuid>,
    pub decided_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}
