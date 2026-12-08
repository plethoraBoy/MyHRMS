//! Application layer: use cases over domain rules and ports.

pub mod payroll_service;
pub mod ports;

pub use payroll_service::PayrollService;
pub use ports::{EmployeeDirectory, PayrollRepository, ProcessOutcome, Totals};
