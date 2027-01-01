# Route sweep

| target | url | status |
|---|---|---:|
| gateway-healthz | http://localhost:8080/healthz | 200 |
| gateway-ready | http://localhost:8080/health/ready | 200 |
| auth-healthz | http://localhost:8081/healthz | 0 |
| organization-healthz | http://localhost:8082/healthz | 0 |
| people-workforce-healthz | http://localhost:8083/healthz | 0 |
| communications-healthz | http://localhost:8085/healthz | 0 |
| finance-payroll-healthz | http://localhost:8087/healthz | 0 |
| talent-hiring-healthz | http://localhost:8088/healthz | 0 |
| work-management-healthz | http://localhost:8094/healthz | 0 |
| school-core-healthz | http://localhost:8095/healthz | 0 |
| school-student-healthz | http://localhost:8096/healthz | 0 |
| school-health-healthz | http://localhost:8097/healthz | 0 |
| school-pharmacy-healthz | http://localhost:8098/healthz | 0 |
| school-reporting-healthz | http://localhost:8099/healthz | 0 |
| login | http://localhost:8080/api/v1/auth/login | 200 |
| auth-me | http://localhost:8080/api/v1/auth/me | 200 |
| org-companies | http://localhost:8080/api/v1/organization/companies?page=1&per_page=10 | 200 |
| employees | http://localhost:8080/api/v1/employees?page=1&per_page=10 | 200 |
| leave-types | http://localhost:8080/api/v1/leave/types?page=1&per_page=10 | 200 |
| notifications | http://localhost:8080/api/v1/notifications?page=1&per_page=10 | 200 |
