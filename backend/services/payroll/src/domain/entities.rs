use chrono::NaiveDate;
use rust_decimal::Decimal;
use uuid::Uuid;

use super::money::Money;

#[derive(Debug, thiserror::Error)]
pub enum PayrollError {
    #[error("invalid payroll state transition from {0}")]
    InvalidTransition(String),
    #[error("no active salary for any employee in this period")]
    NoPayrollData,
    #[error("salary component configuration is invalid")]
    InvalidComponent,
    #[error("employee directory is unavailable")]
    DirectoryUnavailable,
    #[error("payroll record not found")]
    NotFound,
    #[error("separation of duties: the same actor cannot perform this approval step")]
    SeparationOfDuties,
    #[error(transparent)]
    Database(#[from] sqlx::Error),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ComponentKind {
    Earning,
    Deduction,
}

impl ComponentKind {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "earning" => Some(Self::Earning),
            "deduction" => Some(Self::Deduction),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Earning => "earning",
            Self::Deduction => "deduction",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CalcType {
    Fixed,
    PercentOfBasic,
}

impl CalcType {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "fixed" => Some(Self::Fixed),
            "percent_of_basic" => Some(Self::PercentOfBasic),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fixed => "fixed",
            Self::PercentOfBasic => "percent_of_basic",
        }
    }
}

/// A configured earning or deduction. Effective-dated; the repository only
/// returns rows in effect on the payroll date.
#[derive(Debug, Clone)]
pub struct SalaryComponent {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub kind: ComponentKind,
    pub calc_type: CalcType,
    pub amount: Option<Money>,
    pub percent: Option<Decimal>,
}

impl SalaryComponent {
    pub fn amount_for(&self, basic: Money) -> Result<Money, PayrollError> {
        match self.calc_type {
            CalcType::Fixed => self.amount.ok_or(PayrollError::InvalidComponent),
            CalcType::PercentOfBasic => {
                let percent = self.percent.ok_or(PayrollError::InvalidComponent)?;
                Ok(basic.percent_of(percent))
            }
        }
    }
}

/// The employee's basic salary in effect for the run.
#[derive(Debug, Clone)]
pub struct SalarySnapshot {
    pub employee_id: Uuid,
    pub basic_amount: Money,
    pub currency: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunStatus {
    Draft,
    Processed,
    Approved,
    Finalized,
    Reversed,
}

impl RunStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "draft" => Some(Self::Draft),
            "processed" => Some(Self::Processed),
            "approved" => Some(Self::Approved),
            "finalized" => Some(Self::Finalized),
            "reversed" => Some(Self::Reversed),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Processed => "processed",
            Self::Approved => "approved",
            Self::Finalized => "finalized",
            Self::Reversed => "reversed",
        }
    }

    /// The lifecycle is strictly one-way: draft -> processed -> approved -> finalized,
    /// with finalized -> reversed as the only exit. Every step is explicit so no
    /// handler can skip approval or re-process a paid run.
    pub fn next(self, target: RunStatus) -> Result<RunStatus, PayrollError> {
        let allowed = matches!(
            (self, target),
            (RunStatus::Draft, RunStatus::Processed)
                | (RunStatus::Processed, RunStatus::Approved)
                | (RunStatus::Approved, RunStatus::Finalized)
                | (RunStatus::Finalized, RunStatus::Reversed)
        );
        if allowed {
            Ok(target)
        } else {
            Err(PayrollError::InvalidTransition(self.as_str().to_string()))
        }
    }
}

#[derive(Debug, Clone)]
pub struct PayrollRun {
    pub id: Uuid,
    pub year: i32,
    pub month: u32,
    pub status: RunStatus,
    pub processed_by: Option<Uuid>,
    pub approved_by: Option<Uuid>,
}

impl PayrollRun {
    pub fn period_end(&self) -> NaiveDate {
        period_bounds(self.year, self.month).1
    }
}

pub fn period_bounds(year: i32, month: u32) -> (NaiveDate, NaiveDate) {
    let start = NaiveDate::from_ymd_opt(year, month, 1).expect("validated period");
    let end = if month == 12 {
        NaiveDate::from_ymd_opt(year + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(year, month + 1, 1)
    }
    .expect("validated period")
    .pred_opt()
    .expect("valid date");
    (start, end)
}

#[derive(Debug, Clone, PartialEq)]
pub struct PayLine {
    pub component_code: String,
    pub component_name: String,
    pub kind: ComponentKind,
    pub amount: Money,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PayslipCalculation {
    pub gross: Money,
    pub deductions: Money,
    pub net: Money,
    pub lines: Vec<PayLine>,
}

/// The whole calculation is pure: given components and a basic salary it is
/// deterministic and unit-testable without a database.
pub fn calculate_payslip(
    components: &[SalaryComponent],
    salary: &SalarySnapshot,
) -> Result<PayslipCalculation, PayrollError> {
    let mut gross = Money::zero();
    let mut deductions = Money::zero();
    let mut lines = Vec::with_capacity(components.len());
    for component in components {
        let amount = component.amount_for(salary.basic_amount)?;
        match component.kind {
            ComponentKind::Earning => gross = gross + amount,
            ComponentKind::Deduction => deductions = deductions + amount,
        }
        lines.push(PayLine {
            component_code: component.code.clone(),
            component_name: component.name.clone(),
            kind: component.kind,
            amount,
        });
    }
    Ok(PayslipCalculation {
        gross,
        deductions,
        net: gross - deductions,
        lines,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn money(units: i64) -> Money {
        Money::from_decimal(Decimal::new(units * 100, 2))
    }

    fn component(
        code: &str,
        kind: ComponentKind,
        calc_type: CalcType,
        amount: Option<i64>,
        percent: Option<Decimal>,
    ) -> SalaryComponent {
        SalaryComponent {
            id: Uuid::new_v4(),
            code: code.into(),
            name: code.into(),
            kind,
            calc_type,
            amount: amount.map(money),
            percent,
        }
    }

    fn snapshot(basic: i64) -> SalarySnapshot {
        SalarySnapshot {
            employee_id: Uuid::new_v4(),
            basic_amount: money(basic),
            currency: "INR".into(),
        }
    }

    #[test]
    fn computes_gross_deductions_and_net() {
        let components = vec![
            component(
                "BASIC",
                ComponentKind::Earning,
                CalcType::Fixed,
                Some(50_000),
                None,
            ),
            component(
                "HRA",
                ComponentKind::Earning,
                CalcType::PercentOfBasic,
                None,
                Some(Decimal::new(400, 1)),
            ),
            component(
                "PF",
                ComponentKind::Deduction,
                CalcType::PercentOfBasic,
                None,
                Some(Decimal::new(120, 1)),
            ),
            component(
                "TAX",
                ComponentKind::Deduction,
                CalcType::Fixed,
                Some(2_000),
                None,
            ),
        ];
        let result = calculate_payslip(&components, &snapshot(50_000)).unwrap();
        assert_eq!(result.gross, money(70_000)); // 50000 + 20000
        assert_eq!(result.deductions, money(8_000)); // 6000 + 2000
        assert_eq!(result.net, money(62_000));
        assert_eq!(result.lines.len(), 4);
    }

    #[test]
    fn missing_configuration_is_an_error_not_zero() {
        let broken = component(
            "HRA",
            ComponentKind::Earning,
            CalcType::PercentOfBasic,
            None,
            None,
        );
        assert!(calculate_payslip(&[broken], &snapshot(10_000)).is_err());
        let broken_fixed = component("X", ComponentKind::Earning, CalcType::Fixed, None, None);
        assert!(calculate_payslip(&[broken_fixed], &snapshot(10_000)).is_err());
    }

    #[test]
    fn run_lifecycle_is_one_way() {
        use RunStatus::*;
        let status = Draft.next(Processed).unwrap();
        let status = status.next(Approved).unwrap();
        let status = status.next(Finalized).unwrap();
        assert_eq!(status.next(Reversed).unwrap(), Reversed);
        assert!(Draft.next(Approved).is_err());
        assert!(Approved.next(Processed).is_err());
        assert!(Finalized.next(Processed).is_err());
        assert!(Reversed.next(Draft).is_err());
    }

    #[test]
    fn period_bounds_handle_leap_february_and_december() {
        assert_eq!(
            period_bounds(2028, 2).1,
            NaiveDate::from_ymd_opt(2028, 2, 29).unwrap()
        );
        assert_eq!(
            period_bounds(2026, 2).1,
            NaiveDate::from_ymd_opt(2026, 2, 28).unwrap()
        );
        assert_eq!(
            period_bounds(2026, 12).1,
            NaiveDate::from_ymd_opt(2026, 12, 31).unwrap()
        );
        assert_eq!(
            period_bounds(2026, 1).0,
            NaiveDate::from_ymd_opt(2026, 1, 1).unwrap()
        );
    }
}
