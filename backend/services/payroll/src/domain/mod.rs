//! Payroll domain: pure business rules, no database or HTTP.

pub mod attendance;
pub mod entities;
pub mod india_statutory;
pub mod journal;
pub mod money;

pub use attendance::{AttendanceTotal, EmployeeAttendance, apply_attendance};
pub use entities::{
    CalcType, ComponentKind, PayLine, PayrollError, PayrollRun, PayslipCalculation, RunStatus,
    SalaryComponent, SalarySnapshot, calculate_payslip, period_bounds,
};
pub use money::Money;
