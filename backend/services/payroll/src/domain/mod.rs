//! Payroll domain: pure business rules, no database or HTTP.

pub mod entities;
pub mod money;

pub use entities::{
    CalcType, ComponentKind, PayLine, PayrollError, PayrollRun, PayslipCalculation, RunStatus,
    SalaryComponent, SalarySnapshot, calculate_payslip,
};
pub use money::Money;
