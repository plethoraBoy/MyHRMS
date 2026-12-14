# Role and permission matrix

Generated 2026-12-15 from the platform (master) database seed roles.
Tenant-custom roles vary per tenant database and follow the same model;
enforcement is server-side in every service (`require(...)`), never UI-only.

## Platform seed roles

| Role | Permissions |
|---|---|
| `auditor` | audit.view |
| `employee` | attendance.correct, attendance.view, benefits.view, documents.view, employee.view, engagement.view, expense.submit, expense.view, learning.view, leave.apply, leave.view, notification.view, onboarding.view, payroll.view, performance.view, servicedesk.submit, servicedesk.view |
| `hr_manager` | ai.use, asset.manage, asset.view, attendance.approve, attendance.correct, attendance.manage, attendance.view, audit.view, benefits.manage, benefits.view, documents.manage, documents.view, employee.create, employee.status.manage, employee.update, employee.view, engagement.manage, engagement.view, expense.approve, expense.manage, expense.submit, expense.view, learning.manage, learning.view, leave.apply, leave.approve, leave.balance.adjust, leave.holidays.manage, leave.view, notification.manage, notification.view, onboarding.manage, onboarding.view, organization.manage, payroll.approve, payroll.manage, payroll.process, payroll.settings, payroll.view, performance.manage, performance.review, performance.view, recruitment.approve, recruitment.manage, recruitment.view, reports.export, servicedesk.manage, servicedesk.submit, servicedesk.view, workforce.manage, workforce.view |
| `manager` | asset.view, attendance.approve, attendance.correct, attendance.view, benefits.view, documents.view, employee.view, engagement.view, expense.approve, expense.submit, expense.view, learning.view, leave.apply, leave.approve, leave.view, notification.view, onboarding.view, payroll.view, performance.review, performance.view, servicedesk.submit, servicedesk.view, workforce.view |
| `super_admin` | *, ai.use, asset.manage, asset.view, audit.view, auth.access.manage, benefits.manage, benefits.view, documents.manage, documents.view, employee.create, employee.status.manage, employee.update, employee.view, engagement.manage, engagement.view, leave.apply, leave.approve, leave.balance.adjust, leave.holidays.manage, leave.view, notification.manage, notification.view, onboarding.manage, onboarding.view, organization.manage, posh.manage, posh.view, reports.export, workforce.manage, workforce.view |
| `tenant_admin` | ai.use, asset.manage, asset.view, attendance.approve, attendance.correct, attendance.manage, attendance.view, audit.view, auth.access.manage, benefits.manage, benefits.view, documents.manage, documents.view, employee.create, employee.status.manage, employee.update, employee.view, engagement.manage, engagement.view, expense.approve, expense.manage, expense.submit, expense.view, learning.manage, learning.view, leave.apply, leave.approve, leave.balance.adjust, leave.holidays.manage, leave.view, notification.manage, notification.view, onboarding.manage, onboarding.view, organization.manage, payroll.approve, payroll.manage, payroll.process, payroll.settings, payroll.view, performance.manage, performance.review, performance.view, recruitment.approve, recruitment.manage, recruitment.view, reports.export, servicedesk.manage, servicedesk.submit, servicedesk.view, workforce.manage, workforce.view |

## All permission codes

| Code | Description |
|---|---|
| `*` | Platform superuser |
| `ai.use` | Use the AI HR assistant suite (all calls audit-logged) |
| `asset.manage` | Register, assign and retire assets |
| `asset.view` | View asset register and assignments |
| `attendance.approve` | Approve or reject attendance corrections |
| `attendance.correct` | Submit attendance corrections |
| `attendance.manage` | Manage attendance policies |
| `attendance.view` | View attendance records |
| `audit.view` | View audit logs |
| `auth.access.manage` | Manage user roles and grant extra permissions |
| `benefits.manage` | Manage benefit plans and enrollments |
| `benefits.view` | View benefit plans and enrollments |
| `documents.manage` | Upload, version and request signatures on documents |
| `documents.view` | View tenant documents |
| `employee.create` | Create employees |
| `employee.status.manage` | Activate, suspend, terminate employees |
| `employee.update` | Update employees |
| `employee.view` | View employees |
| `engagement.manage` | Create surveys and view aggregated results |
| `engagement.view` | View recognitions and engagement surveys |
| `expense.approve` | Approve, reject or reimburse expense claims |
| `expense.manage` | Manage expense categories |
| `expense.submit` | Submit expense claims |
| `expense.view` | View own expense claims |
| `learning.manage` | Manage courses, sessions, enrollments and certifications |
| `learning.view` | View the learning catalogue and own enrollments |
| `leave.apply` | Apply for leave |
| `leave.approve` | Approve or reject leave |
| `leave.balance.adjust` | HR adjustments to leave balances |
| `leave.holidays.manage` | Create and delete tenant holidays |
| `leave.view` | View leave applications |
| `notification.manage` | Manage notification templates |
| `notification.view` | View notification templates |
| `onboarding.manage` | Run onboarding/offboarding: templates, cases, task assignment |
| `onboarding.view` | View own onboarding/offboarding checklists |
| `organization.manage` | Manage companies and departments |
| `payroll.approve` | Approve and finalize payroll runs |
| `payroll.manage` | Manage salary components and employee salaries |
| `payroll.process` | Process payroll runs |
| `payroll.settings` | Manage statutory payroll settings |
| `payroll.view` | View own payslips |
| `performance.manage` | Manage cycles, goals and competencies |
| `performance.review` | Review employees: manager assessment and rating |
| `performance.view` | View own goals and reviews |
| `platform.admins.manage` | Manage platform administrators |
| `platform.audit.view` | View platform audit history |
| `platform.billing.manage` | Manage plans, subscriptions and invoices |
| `platform.billing.view` | View billing |
| `platform.dashboard.view` | View platform dashboard |
| `platform.infrastructure.manage` | Manage infrastructure and backups |
| `platform.infrastructure.view` | View infrastructure |
| `platform.modules.manage` | Manage modules, studio and releases |
| `platform.modules.view` | View product modules |
| `platform.security.manage` | Manage security configuration |
| `platform.security.view` | View security and audit |
| `platform.settings.manage` | Manage platform settings |
| `platform.support.manage` | Manage support tickets and access grants |
| `platform.tenants.create` | Create tenants |
| `platform.tenants.manage` | Manage tenant lifecycle |
| `platform.tenants.suspend` | Suspend and reactivate tenants |
| `platform.tenants.view` | View tenants |
| `posh.manage` | Record and work confidential POSH cases (Internal Committee only) |
| `posh.view` | Access confidential POSH cases (Internal Committee only) |
| `recruitment.approve` | Approve or reject offers |
| `recruitment.manage` | Manage requisitions, candidates, interviews and offers |
| `recruitment.view` | View requisitions, candidates and pipeline |
| `reports.export` | Export reports |
| `servicedesk.manage` | Handle tickets: assign, change status, internal notes, categories |
| `servicedesk.submit` | Raise service desk tickets |
| `servicedesk.view` | View own service desk tickets |
| `workforce.manage` | Manage workforce plans and contractor engagements |
| `workforce.view` | View workforce plans, positions and contractor engagements |
