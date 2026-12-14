# Cross-module workflows

2026-12-15. The integrated processes that actually execute today, with the
mechanism at each hop. Anything not listed here is roadmap, not shipped.

| Process | Flow (system of record per hop) |
|---|---|
| Hire → onboard → work | Recruitment requisition → candidate → application stages → offer accepted → (HR creates employee in employee service, login provisioned via auth internal API with compensation on failure) → onboarding case from template → tasks auto-complete as prerequisites land |
| Employee create | Organization company validated (org internal API) → plan seat cap checked atomically (advisory lock + conditional INSERT) → employee row + history + `employee.created` outbox event in one tx → notification service delivers in-app |
| Leave → approval → balance | Apply (idempotency-key, overlap + balance checks under lock, holidays excluded) → manager/HR decision (delegation honored, self-approval blocked) → balance deducted at approval, restored on cancel-before-approval rules in handler |
| Attendance correction → record | Employee requests correction → manager/HR decides → attendance record updated in the same decision tx |
| Expense → reimbursement | Claim submitted (category caps) → approver decision → reimbursed status; travel requests follow the same pattern |
| Payroll run | Components + salaries configured → run created (period) → processed (employee directory via internal API; NUMERIC money; one-way lifecycle) → approved → finalized; payslips readable by owner/HR |
| Payroll inputs | Attendance/leave data are inputs *by reference* (payroll reads employee directory; attendance/leave effects on pay are configuration via salary components, not an automated feed — gap recorded in `PRODUCT_GAP_ANALYSIS.md`) |
| Document signature | HR creates document + signature request → requested user signs/declines (`respond_signature`) → status history on the request row |
| Tenant lifecycle | Platform creates organization → provisioning job (server → database → migrations → verify → seed tenant row) → tenant admin invited/created → subscription plan assigned → module assignments synced → lifecycle worker renewals/expiry → suspend blocks tenant routing immediately, reactivate restores |
| Support access | Platform grants time-boxed scoped grant → operator browses tenant menus in preview (effective tenant set by middleware, audited), read scope enforced; write scope requires the mutation permission of that area |
| Notifications | Any service enqueues outbox event in its write tx → notification worker resolves recipient (employee→user), renders template, writes in-app notification idempotently → failures dead-letter with tenant scope, replayable by `notification.manage` within the owning tenant |

## Known seams (honest)

- Payroll does not yet consume attendance/leave automatically.
- Custom builder workflows do not yet drive module-native approvals
  (leave/expense/payroll decisions stay in their owning services).
- Project tasks do not yet feed timesheets/payroll (no timesheet domain).
