# Authorization

Enforcement is in the Rust services (`hrms_security::require` + row scoping). The
frontend only hides actions.

## Roles (seeded, platform-wide)

| Role | Permissions |
|---|---|
| `super_admin` | `*` |
| `tenant_admin` | employee view/create/update/status, organization.manage, leave apply/view/approve, audit.view, reports.export |
| `hr_manager` | same as tenant_admin |
| `manager` | employee.view, leave apply/view/approve |
| `employee` | employee.view, leave apply/view |
| `auditor` | audit.view |

Permissions are rows in `auth.permissions` joined through `role_permissions`; roles
are assigned per user in `user_roles`. Adding a permission is data, not code. Each
module migration seeds its own permission family (`attendance.*`, `payroll.*`,
`recruitment.*`, …); the canonical UI list is `packages/shared/src/permissions.ts`.

## Access matrix (key resources)

| Resource | employee | manager | hr_manager | tenant_admin | auditor |
|---|---|---|---|---|---|
| Own employee record | view | view | manage | manage | view |
| Other employees | tenant list* | direct reports only | all in tenant | all in tenant | all in tenant |
| Leave apply | own | own | own | own | – |
| Leave approve | – | direct reports | any | any | – |
| Organization manage | – | – | – | yes | – |
| Audit log | – | – | view | view | view |

\* `employee.view` lists employees within the manager's scope; other roles see the tenant.

## Cross-cutting rules

- Tenant boundary always comes from the JWT (`tid`), never a request parameter.
- Self-approval of leave is always rejected, even for HR.
- Internal endpoints require the shared internal token and are not routed by the gateway.
- Salary and bank fields are projectable: payroll data is guarded by its own
  permissions (`payroll.view/manage/process/approve/settings`), never by the
  generic employee permission.
