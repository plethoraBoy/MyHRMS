pub mod api;
pub mod expiry;
pub mod idempotency;
pub mod openapi;
pub mod policy;

/// Background worker started by the people-workforce binary (monthly accrual).
pub use api::run_accrual_worker;
