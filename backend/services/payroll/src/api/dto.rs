use chrono::{DateTime, NaiveDate, Utc};
use hrms_common::PageRequest;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub(super) struct ComponentCreate {
    pub code: String,
    pub name: String,
    pub kind: String,
    pub calc_type: String,
    pub amount: Option<Decimal>,
    pub percent: Option<Decimal>,
    pub taxable: Option<bool>,
    pub effective_from: Option<NaiveDate>,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct ComponentRow {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub kind: String,
    pub calc_type: String,
    pub amount: Option<Decimal>,
    pub percent: Option<Decimal>,
    pub taxable: bool,
    pub effective_from: NaiveDate,
    pub effective_to: Option<NaiveDate>,
    pub is_active: bool,
}

#[derive(Debug, Deserialize)]
pub(super) struct SalaryCreate {
    pub employee_id: Uuid,
    pub basic_amount: Decimal,
    pub currency: Option<String>,
    pub effective_from: NaiveDate,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct SalaryRow {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub basic_amount: Decimal,
    pub currency: String,
    pub effective_from: NaiveDate,
    pub effective_to: Option<NaiveDate>,
}

#[derive(Debug, Deserialize)]
pub(super) struct RunCreate {
    pub year: i32,
    pub month: i32,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct RunRow {
    pub id: Uuid,
    pub year: i32,
    pub month: i32,
    pub status: String,
    pub totals_earnings: Decimal,
    pub totals_deductions: Decimal,
    pub totals_net: Decimal,
    pub processed_at: Option<DateTime<Utc>>,
    pub approved_at: Option<DateTime<Utc>>,
    pub finalized_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ListQuery {
    pub employee_id: Option<Uuid>,
    #[serde(flatten)]
    pub page: PageRequest,
}

#[derive(Debug, Serialize, FromRow)]
pub(super) struct PayslipRow {
    pub id: Uuid,
    pub run_id: Uuid,
    pub employee_id: Uuid,
    pub period_year: i32,
    pub period_month: i32,
    pub gross: Decimal,
    pub deductions: Decimal,
    pub net: Decimal,
    pub currency: String,
    pub generated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct StatutoryUpsert {
    pub country_code: String,
    pub key: String,
    pub value: Decimal,
    pub effective_from: NaiveDate,
    pub effective_to: Option<NaiveDate>,
}

/// Input for the statutory preview. `basic` is optional: when omitted the
/// preview treats the whole gross as basic (see the domain module docs).
#[derive(Debug, Deserialize)]
pub(super) struct StatutoryPreviewRequest {
    pub gross: Decimal,
    pub basic: Option<Decimal>,
}
