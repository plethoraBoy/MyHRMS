use hrms_common::ApiResponse;
use serde::Deserialize;
use uuid::Uuid;

use crate::application::EmployeeDirectory;
use crate::domain::PayrollError;

#[derive(Debug, Deserialize)]
struct EmployeeRow {
    id: Uuid,
    status: String,
}

/// Calls the employee service's internal API - never its database.
#[derive(Clone)]
pub struct HttpEmployeeDirectory {
    pub base_url: String,
    pub internal_token: String,
}

impl EmployeeDirectory for HttpEmployeeDirectory {
    async fn active_employee_ids(&self, tenant: Uuid) -> Result<Vec<Uuid>, PayrollError> {
        let url = format!("{}/internal/employees?tenant_id={}", self.base_url, tenant);
        let response = reqwest::Client::new()
            .get(url)
            .header("x-internal-token", &self.internal_token)
            .send()
            .await
            .map_err(|_| PayrollError::DirectoryUnavailable)?;
        if !response.status().is_success() {
            return Err(PayrollError::DirectoryUnavailable);
        }
        let payload: ApiResponse<Vec<EmployeeRow>> = response
            .json()
            .await
            .map_err(|_| PayrollError::DirectoryUnavailable)?;
        Ok(payload
            .data
            .into_iter()
            .filter(|row| row.status == "active" || row.status == "probation")
            .map(|row| row.id)
            .collect())
    }
}
