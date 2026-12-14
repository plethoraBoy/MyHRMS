# Workflow catalogue

2026-12-15. Two workflow mechanisms exist and are complementary:
**module-native approvals** (below) and the **workflow builder**
(`shared.workflow_definitions` / instances in the organization service,
JSON-defined steps executed via `/api/v1/workflows/*`).

| Workflow | Mechanism | Trigger → decision path | Audit |
|---|---|---|---|
| Leave request | Native | Employee applies → manager/HR approve or reject (`POST /leave/applications/{id}/decision`), delegation aware, self-approval blocked | `leave.approval_actions` history + outbox event |
| Leave delegation | Native | Employee delegates decisions to another user with date bounds | delegation rows consulted by `decide` |
| Attendance correction | Native | Employee requests correction → manager/HR decision updates the record | correction row decision fields |
| Expense claim | Native | Draft → submitted → approved/rejected → reimbursed; category caps enforced | claim decision fields |
| Travel request | Native (expense service) | Requested → approved/rejected by status endpoint | travel row status history |
| Payroll run | Native | Created → processed → approved → finalized (reversible before finalize); one-way lifecycle | run rows + payslips, outbox events |
| Onboarding case | Native | Template tasks → case in progress → tasks completed (required-task gate) → completed/cancelled | task statuses, case timestamps |
| Recruitment stage move | Native | Application stage transitions incl. interview feedback and offers | stage history via application rows |
| Onboarding/offboarding documents | Native (documents) | Signature requests → signed/declined by the requested user | signature request rows |
| Custom workflows | Builder | JSON steps defined per tenant; instances advance step-by-step with history | `workflow_step_events` |
| Tenant module requests | Platform | Tenant requests module → platform approves/denies in studio | platform audit log |
| Support access grants | Platform | Operator requests scoped, expiring tenant access; effective tenant set by middleware | grant rows + audit |

## Unified approval inbox (added 2026-12-15)

`GET /api/v1/approvals/inbox` (gateway) aggregates the three highest-volume
decision queues — pending leave applications, pending attendance
corrections, submitted expense claims — by calling each owning service's
own scoped list endpoint with the caller's token. Items shown are exactly
those the caller may act on; decisions are executed in the owning modules
(`/leave`, `/attendance`, `/expenses`). Unavailable sources are reported
in the response, never silently dropped. A general-purpose cross-module
workflow inbox requires the builder engine to become the execution layer
for module approvals, which is roadmap Phase C/G work, not a display hack.
