use chrono::NaiveDate;
use uuid::Uuid;

use crate::domain::{
    EmployeeAttendance, Money, PayrollError, PayrollRun, PayslipCalculation, RunStatus,
    SalaryComponent, SalarySnapshot,
};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Totals {
    pub earnings: Money,
    pub deductions: Money,
    pub net: Money,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProcessOutcome {
    pub run_id: Uuid,
    pub employees: usize,
    pub totals: Totals,
}

/// Persistence port. The domain service depends on this, not on SQLx.
///
/// `async fn` in a trait is used generically (never as `dyn`), so the missing
/// auto-trait bounds are not a concern here.
#[allow(async_fn_in_trait)]
pub trait PayrollRepository: Send + Sync {
    async fn load_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
    ) -> Result<Option<PayrollRun>, PayrollError>;

    /// Compare-and-set transition: returns false when another request changed
    /// the status first (lost update).
    async fn transition_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        from: RunStatus,
        to: RunStatus,
        actor: Uuid,
    ) -> Result<bool, PayrollError>;

    async fn list_components(
        &self,
        tenant: Uuid,
        on: NaiveDate,
    ) -> Result<Vec<SalaryComponent>, PayrollError>;

    async fn list_salaries(
        &self,
        tenant: Uuid,
        on: NaiveDate,
    ) -> Result<Vec<SalarySnapshot>, PayrollError>;

    /// Read-only attendance totals per employee for a payroll period, used to
    /// apply loss-of-pay and overtime adjustments. Employees without any
    /// attendance rows in the period are simply absent from the result.
    async fn attendance_totals(
        &self,
        tenant: Uuid,
        start: NaiveDate,
        end: NaiveDate,
    ) -> Result<Vec<EmployeeAttendance>, PayrollError>;

    /// Replaces this run's items and payslips and stores the totals, atomically.
    async fn save_processed(
        &self,
        tenant: Uuid,
        run: &PayrollRun,
        payslips: &[(SalarySnapshot, PayslipCalculation)],
        actor: Uuid,
    ) -> Result<(), PayrollError>;
}

/// The employee service is the source of truth for who is employed.
#[allow(async_fn_in_trait)]
pub trait EmployeeDirectory: Send + Sync {
    async fn active_employee_ids(&self, tenant: Uuid) -> Result<Vec<Uuid>, PayrollError>;
}
