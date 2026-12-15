# Service merge mapping (old → new)

| Old deployable | New deployable | Notes |
|---|---|---|
| gateway | gateway | Routes repointed to merged upstreams; paths unchanged. |
| auth | auth (identity-access) | Unchanged binary; platform vs tenant authorization boundary unchanged. |
| organization | organization (platform control plane) | Tenant modules extracted: workforce+locations → people-workforce; assets+documents → work-management. AI/forms/workflows/reports remain (shared cross-domain services). |
| employee | people-workforce | Internal module (`hrms-employee` lib). |
| leave | people-workforce | Internal module. |
| attendance | people-workforce | Internal module. |
| onboarding | people-workforce | Internal module. |
| recruitment | talent-hiring | Internal module. |
| performance | talent-hiring | Internal module. |
| learning | talent-hiring | Internal module. |
| payroll | finance-payroll | Internal module; payroll permission/transaction boundaries unchanged. |
| expense | finance-payroll | Internal module. |
| projects | work-management | Internal module. |
| servicedesk | work-management | Internal module. |
| notification | communications | Internal module. |
| connect | communications | Internal module (E2EE envelopes unchanged). |

Deployable count: 16 → 8 application components (+ postgres/redis infra).
