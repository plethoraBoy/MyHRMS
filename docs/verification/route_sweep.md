# Route sweep

| service | path | method | status | source | note |
|---|---|---|---:|---|---|
| gateway | /healthz | GET | 200 | gateway |  |
| gateway | /health/ready | GET | 200 | gateway |  |
| postgres | pg_isready | CMD | 200 | internal | pg_isready |
| redis | redis-cli ping | CMD | 200 | internal | PONG |
| clamav | pidof clamd healthcheck | HEALTH | healthy | docker-inspect | no http endpoint |
| auth | /healthz | GET | 200 | internal | docker exec curl |
| organization | /healthz | GET | 200 | internal | docker exec curl |
| people-workforce | /healthz | GET | 200 | internal | docker exec curl |
| communications | /healthz | GET | 200 | internal | docker exec curl |
| finance-payroll | /healthz | GET | 200 | internal | docker exec curl |
| talent-hiring | /healthz | GET | 200 | internal | docker exec curl |
| work-management | /healthz | GET | 200 | internal | docker exec curl |
| school-core | /healthz | GET | 200 | internal | docker exec curl |
| school-student | /healthz | GET | 200 | internal | docker exec curl |
| school-health | /healthz | GET | 200 | internal | docker exec curl |
| school-pharmacy | /healthz | GET | 200 | internal | docker exec curl |
| school-reporting | /healthz | GET | 200 | internal | docker exec curl |
| gateway->auth | /api/v1/auth/login | POST | 200 | gateway |  |
| gateway->auth | /api/v1/auth/me | GET | 200 | gateway |  |
| gateway->organization | /api/v1/organization/companies?page=1&per_page=10 | GET | 200 | gateway |  |
| gateway->people-workforce | /api/v1/employees?page=1&per_page=10 | GET | 200 | gateway |  |
| gateway->people-workforce | /api/v1/leave/types?page=1&per_page=10 | GET | 200 | gateway |  |
| gateway->communications | /api/v1/notifications?page=1&per_page=10 | GET | 200 | gateway |  |
