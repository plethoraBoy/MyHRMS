//! Infrastructure: adapters implementing the application ports.

pub mod directory;
pub mod repository;

pub use directory::HttpEmployeeDirectory;
pub use repository::PgPayrollRepository;
