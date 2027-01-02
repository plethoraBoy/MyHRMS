use std::collections::HashMap;

use chrono::Datelike;
use uuid::Uuid;

use crate::domain::{
    AttendanceTotal, PayrollError, PayslipCalculation, RunStatus, SalarySnapshot, apply_attendance,
    calculate_payslip, period_bounds,
};

use super::ports::{EmployeeDirectory, PayrollRepository, ProcessOutcome, Totals};

/// Use cases for the payroll run lifecycle. Generic over its ports so the same
/// logic runs against Postgres in production and stubs in tests.
pub struct PayrollService<R: PayrollRepository, D: EmployeeDirectory> {
    repository: R,
    directory: D,
}

impl<R: PayrollRepository, D: EmployeeDirectory> PayrollService<R, D> {
    pub fn new(repository: R, directory: D) -> Self {
        Self {
            repository,
            directory,
        }
    }

    /// Calculates every active employee's payslip for the run's period and
    /// stores it. Only a draft run can be processed, and only once.
    pub async fn process_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        actor: Uuid,
    ) -> Result<ProcessOutcome, PayrollError> {
        let run = self
            .repository
            .load_run(tenant, run_id)
            .await?
            .ok_or(PayrollError::NotFound)?;
        run.status.next(RunStatus::Processed)?;

        let active = self.directory.active_employee_ids(tenant).await?;
        let components = self
            .repository
            .list_components(tenant, run.period_end())
            .await?;
        if components.is_empty() {
            return Err(PayrollError::NoPayrollData);
        }
        let salaries = self
            .repository
            .list_salaries(tenant, run.period_end())
            .await?;

        // Attendance totals for the same calendar period drive LOP and
        // overtime lines. Read once for the whole run (one grouped query).
        let (period_start, period_end) = period_bounds(run.year, run.month as u32);
        let calendar_days = period_end.day();
        let attendance: HashMap<Uuid, AttendanceTotal> = self
            .repository
            .attendance_totals(tenant, period_start, period_end)
            .await?
            .into_iter()
            .map(|row| (row.employee_id, row.total))
            .collect();

        let mut payslips: Vec<(SalarySnapshot, PayslipCalculation)> = Vec::new();
        for salary in salaries
            .into_iter()
            .filter(|s| active.contains(&s.employee_id))
        {
            let calculation = calculate_payslip(&components, &salary)?;
            // Employees without attendance rows default to full attendance:
            // no LOP, no overtime.
            let calculation = match attendance.get(&salary.employee_id) {
                Some(total) => {
                    apply_attendance(calculation, salary.basic_amount, total, calendar_days)
                }
                None => calculation,
            };
            payslips.push((salary, calculation));
        }
        if payslips.is_empty() {
            return Err(PayrollError::NoPayrollData);
        }

        let totals = totals(&payslips);
        self.repository
            .save_processed(tenant, &run, &payslips, actor)
            .await?;
        Ok(ProcessOutcome {
            run_id,
            employees: payslips.len(),
            totals,
        })
    }

    pub async fn approve_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        actor: Uuid,
    ) -> Result<(), PayrollError> {
        self.transition(tenant, run_id, RunStatus::Approved, actor)
            .await
    }

    pub async fn finalize_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        actor: Uuid,
    ) -> Result<(), PayrollError> {
        self.transition(tenant, run_id, RunStatus::Finalized, actor)
            .await
    }

    pub async fn reverse_run(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        actor: Uuid,
    ) -> Result<(), PayrollError> {
        self.transition(tenant, run_id, RunStatus::Reversed, actor)
            .await
    }

    async fn transition(
        &self,
        tenant: Uuid,
        run_id: Uuid,
        target: RunStatus,
        actor: Uuid,
    ) -> Result<(), PayrollError> {
        let run = self
            .repository
            .load_run(tenant, run_id)
            .await?
            .ok_or(PayrollError::NotFound)?;
        let next = run.status.next(target)?;
        if !self
            .repository
            .transition_run(tenant, run_id, run.status, next, actor)
            .await?
        {
            return Err(PayrollError::InvalidTransition(run.status.as_str().into()));
        }
        Ok(())
    }
}

pub fn totals(payslips: &[(SalarySnapshot, PayslipCalculation)]) -> Totals {
    payslips
        .iter()
        .fold(Totals::default(), |acc, (_, slip)| Totals {
            earnings: acc.earnings + slip.gross,
            deductions: acc.deductions + slip.deductions,
            net: acc.net + slip.net,
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{CalcType, ComponentKind, Money, PayLine, SalaryComponent};
    use rust_decimal::Decimal;

    fn money(units: i64) -> Money {
        Money::from_decimal(Decimal::new(units * 100, 2))
    }

    fn slip(gross: i64, deductions: i64) -> PayslipCalculation {
        PayslipCalculation {
            gross: money(gross),
            deductions: money(deductions),
            net: money(gross - deductions),
            lines: vec![PayLine {
                component_code: "X".into(),
                component_name: "X".into(),
                kind: ComponentKind::Earning,
                amount: money(gross),
            }],
        }
    }

    #[test]
    fn totals_sum_every_payslip() {
        let snapshot = SalarySnapshot {
            employee_id: Uuid::new_v4(),
            basic_amount: money(1),
            currency: "INR".into(),
        };
        let result = totals(&[(snapshot.clone(), slip(100, 10)), (snapshot, slip(50, 5))]);
        assert_eq!(result.earnings, money(150));
        assert_eq!(result.deductions, money(15));
        assert_eq!(result.net, money(135));
    }

    #[test]
    fn empty_totals_are_zero() {
        assert_eq!(totals(&[]), Totals::default());
        assert_eq!(Totals::default().net, Money::zero());
    }

    #[test]
    fn component_percent_is_applied_to_basic() {
        let component = SalaryComponent {
            id: Uuid::new_v4(),
            code: "HRA".into(),
            name: "House rent".into(),
            kind: ComponentKind::Earning,
            calc_type: CalcType::PercentOfBasic,
            amount: None,
            percent: Some(Decimal::new(500, 1)),
        };
        assert_eq!(component.amount_for(money(1000)).unwrap(), money(500));
    }
}
