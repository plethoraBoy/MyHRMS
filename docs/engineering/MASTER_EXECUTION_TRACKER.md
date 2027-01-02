# MyHRMS Master Execution Tracker

**Owner (main orchestrator):** opencode / iceman-free (this session)  
**Last updated:** 2027-01-02 (Phase 2 CI unblock PR #21 merged; Team A/B read-only investigations launched) 
**Source of truth:** GitHub repo `plethoraBoy/MyHRMS` + local workspace `F:\freelance projects\freelance projects\myHRMS`

## Ground truth (verified)

- Workspace: clean (`main...origin/main`, no local dirty/untracked files at inspection).
- Phase 1 security commit on `main`: `2ab6c74f91ff2424ec95e870c6d49549635b2c1c` (verified in git log).
- Phase 2 PR #20 (`sec/phase2-document-visibility`, "security: enforce document visibility in ai document endpoints"): **MERGED** into `main` as `ce58ae25261f725aae26fc023f778bc55217889b` (merge commit `ce58ae2`). GitHub PR state: MERGED, reviewDecision=REVIEW_REQUIRED (historical), mergeable=UNKNOWN (post-merge). Verified via `gh pr view 20`.
- PR #20 checks (at merge time, verified via `gh pr view 20`): backend/frontend/gitleaks/codeql/cargo-audit/cargo-deny/trivy/checkov/link-validation/native checks/backup-restore = SUCCESS; **npm-audit = FAILURE**; **E2E (Playwright) = FAILURE**.
- Post-merge `main` (head `ce58ae2`) workflow status (verified via `gh run list`): Security = FAILURE (run 53212330795); CI = IN_PROGRESS at inspection; CodeQL = SUCCESS; Cross-platform checks = SUCCESS. Earlier main run Security also FAILURE (run 53211965679).
- Local reproduction of npm-audit failure: `yarn npm audit --all --recursive` exits 1 due to `eslint@9.39.5` deprecation advisory (moderate) reported for `web@workspace:apps/web`. This matches CI Security/npm-audit failure signature.
- Project skills dirs (`.opencode/skills`, `.agents/skills`, `.claude/skills`): none found.
- Referenced prior sessions (not directly inspectable with available tools): `ses_d2c996e1fffeUAn9BjyFT5ECqZ` (S3 audit), `ses_d2c996e1effe8wlfANxgWVPbuv` (employee architecture audit). Status unknown; do not treat as completed evidence.

## Phase tracker

| Phase | Task ID | Assigned bot | Reviewer bot | Required skills | Dependencies | Files owned | Findings | Status | Tests | Review | Commit SHA | PR URL | CI state | Merge state | Remaining blockers |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | P1-security-baseline | (historical) | (historical) | n/a | none | n/a | Hardened gateway auth + document download access (per commit) | MERGED | not re-run this session | historical | `2ab6c74` | n/a (direct/previous) | historical | MERGED | none recorded here |
| 2 | P2-doc-visibility | (historical) | (historical) | n/a | P1 | work-management/AI doc endpoints (per PR title) | Document visibility enforced in AI document endpoints | MERGED | PR checks: 2 failing (npm-audit, Playwright E2E) at merge time | REVIEW_REQUIRED (historical) | `18b76ba` / merge `ce58ae2` | https://github.com/plethoraBoy/MyHRMS/pull/20 | main Security FAILURE; CI was in-progress at inspection | MERGED | npm-audit (eslint deprecation) blocks security workflow; E2E failure needs diagnosis; Phase 2 scope still incomplete per mission (all doc/attachment/upload/download/scan lifecycle not fully verified) |
| 2 | P2-followup-ci-audit | bot-release-ops (completed, ses_d2c83821cffex1qXhSptqj9tb6) + main-agent minimal fix | bot-release-ops-2 pending | git-workflow-and-versioning, ci-cd-and-automation, code-review-and-quality | P2 merged | read-only audit + backend/services/employee/src/api/custom_fields.rs (clippy-only fix) | Confirmed: backend clippy dead_code (`employee_in_tenant`) + npm-audit eslint deprecation + E2E seed mismatch (Engineering). Dead-code fixed in PR #21. npm-audit/E2E still open. | PR_OPEN | `cargo fmt --all --check` PASS; `cargo clippy --workspace --all-targets -- -D warnings` PASS (exit 0) | pending | `e26bcd9` | https://github.com/plethoraBoy/MyHRMS/pull/21 | not checked after PR creation | OPEN | npm-audit policy/fix + E2E seed/contract fix still needed; PR #21 needs review/checks |
| 2 | P2-storage-lifecycle-audit | bot-appsec-engineer (completed ses_d2c83821affeHGR9kJv0oZFOx6; follow-up A1 ses_d2c6534ccffdb4ryS8m6MREOdS running) + bot-cloud-infra-security (completed A1 ses_d2c6534cbffeFXn95Y2w4cEitV) + bot-database-architect-lead (A1 ses_d2c6534c8ffexHjHKMMSooNHOg running) | bot-hardening-auditor (pending after design approval) | security-and-hardening, myhrms-document-storage-security, myhrms-multitenant-security | P2 merged | read-only audits | WM-DOC-01 HIGH confirmed (S3 presign upload lacks completion/scan/quota/version lifecycle; presign endpoints exist but DB bytea remains storage source per code). Cloud/infra: no S3 bucket/IAM/quarantine-clean/version-pin/queue IaC evidenced in repo. | IN_PROGRESS | not run | none | - | - | n/a | n/a | Reconcile A1 appsec/db/cloud reports; approve target state machine before any code |
| 3 | P3-employee-authz-audit | bot-spec-architect (completed, ses_d2c838219ffe2UStu8BjEtDTLm) + bot-appsec-engineer follow-up pending | bot-hardening-auditor | security-and-hardening, planning-and-task-breakdown, api-and-interface-design | P2 follow-up | read-only audit (no files modified) | No confirmed BOLA/IDOR from static read; candidates: delete uses role-name check not permission (employee.rs:844-851), manager write/object-scope review for update/transfer/custom-values, data-minimization review for scoped reads, duplicate transfer routes, internal /internal/* defense-in-depth confirmation, frontend client gaps for history/employment/docs/transfer/separations | REVIEW | not run (static audit) | pending independent validation | - | - | n/a | n/a | Needs runtime/integration authz tests and AppSec confirmation before implementation |
| 4-11 | P4-P11 | TBD | TBD | TBD | prior phases | TBD | not started | NOT_STARTED | not run | none | - | - | n/a | n/a | blocked by phased execution/dependencies |

## Decisions / constraints (active)

- Do not push directly to `main`; do not force-push; do not bypass required checks/reviews.
- One focused PR per phase. PR #20 is already merged, so remaining Phase 2 work requires a new focused branch/PR.
- Preserve unrelated dirty/untracked files (none currently present).
- No unsupported "secure/fixed/tested/production-ready" claims without evidence.
- Use non-superuser `NOBYPASSRLS` roles for RLS verification; never claim production RLS verification from local disposable DB.
- Browser namespace/skill availability fluctuates; confirm before use.

## Next actions (evidence-based)

1. Diagnose main Security/npm-audit and E2E Playwright failure with logs and local reproduction; isolate fixes by ownership.
2. Run read-only Phase 2 storage/document lifecycle audit (S3 presign/upload/scan/download, attachments across services) and produce confirmed findings.
3. Run read-only Phase 3 employee route + authorization audit (BOLA/IDOR/object ownership/tenant scope).
4. Create focused fix branch/PR for confirmed CI/security blockers (separate from feature-scope work).
5. Continue phased implementation only after file ownership + dependency map is recorded.

## Audit summaries (evidence; read-only subagent reports)

### P2-followup-ci-audit (bot-release-ops, ses_d2c83821cffex1qXhSptqj9tb6) â€” COMPLETED (audit)
- Confirmed: Security workflow 53212330795 failed only on `npm-audit` job (`yarn npm audit --all --recursive`) due to eslint@9.39.5 deprecation advisory (moderate), not a confirmed CVE.
- Confirmed: CI 53212330838 failed on backend clippy dead_code (`employee_in_tenant` unused at `backend/services/employee/src/api/custom_fields.rs:110`, only definition found) and Playwright E2E.
- Confirmed: `workflow.spec.ts` "hire, apply for leave..." times out waiting for Department option `Engineering` (pickOption line ~77/132). CI bootstraps admin but does not seed company/department; local `scripts/seed_e2e_tenant.ps1` does seed them.
- Partially confirmed (evidence gap): visual-qa crawl saw 502/429 on routes during same run; service-log root cause not pulled.
- Recommended minimal fixes (separate/focused): remove/legitimately use dead function; align CI E2E seed data with test contract; resolve eslint deprecation via supported upgrade or narrowly justified audit policy (no blanket suppression).

### P2-storage-lifecycle-audit (bot-appsec-engineer, ses_d2c83821affeHGR9kJv0oZFOx6) â€” COMPLETED (audit)
- Confirmed mitigations: work-management JSON upload/download enforce tenant scope, permissions, visibility, scan gating, quota locking; presigned download fail-closes on missing/unscannable scan record; AI document endpoints enforce tenant+visibility checks; connect attachments tenant/membership scoped; payroll payslip PDF tenant/self scoped.
- HIGH (confirmed/unfixed gap): WM-DOC-01 S3 presigned-upload path has no completion/scan/quota/version-record lifecycle (direct upload bypass can create orphan/unscanned objects; download URL issuance blocks untracked versions but lifecycle incomplete).
- MEDIUM: WM-DOC-02 presigned download bearer URL valid until expiry (issuance-time authz only; rescan cannot revoke issued URL).
- LOW: CONNECT-ATT-01 client-declared attachment size_bytes not payload-verified; E2EE content unscannable (tradeoff).
- INFO: expense receipt/school report/student import surfaces are metadata/URL/string only; no binary upload/download handlers found there. No profile image/recruitment/procurement binary handlers found by scan (frontend/external flows not audited).
- Remaining gap: real S3 direct-upload completion/scan lifecycle still unverified/incomplete; deployed bucket policy not verifiable from code.

### P3-employee-authz-audit (bot-spec-architect, ses_d2c838219ffe2UStu8BjEtDTLm) â€” COMPLETED (audit)
- No confirmed BOLA/IDOR from static read; candidates listed in tracker row (delete role-name guard, manager write/object-scope review, data minimization, duplicate transfer routes, internal exposure defense-in-depth, frontend client gaps).


## W3B status update (2027-01-02, main-agent evidence pass)

- **W3B-1 (npm-audit) — RESOLVED (case a).** PR #23 (`fix/w2a-eslint-supported`, merge `df30a0e`) merged to `main`. Post-merge Security run `53223673621` on main: `npm-audit` job SUCCESS (also cargo-audit/cargo-deny/gitleaks/trivy/checkov all SUCCESS). Root cause was `eslint@9.39.5` deprecation advisory (moderate), not a confirmed CVE; fixed by upgrading eslint to supported 10.x in PR #23. No re-fix/revert needed.
- **W3B-3 (merge chain) — PARTIALLY COMPLETE.** PR #23 MERGED. PR #22 MERGED (`55c5a1a`). Both merge commits are on `main`. No open PRs at inspection (`gh pr list --state open` empty). Remaining blocker is red E2E on `main` (not a PR merge blocker now; it's a main CI health blocker).
- **W3B-2 (E2E Playwright) — DIAGNOSED (evidence).** Main CI run `53223673668` (head `df30a0e`, post PR #23) failed only job `E2E (Playwright)`; backend/frontend/link-validation/backup-restore all SUCCESS. Failing tests (6): `visual-qa routes: dashboard/people/finance/school/settings` + `workflow.spec.ts: hire, apply for leave, approve, balance updates`. Passing: a11y smoke, visual-qa screenshots, theme toggle, platform deny, unauth redirect. Platform visual sweep skipped.
  - **502 Bad Gateway (confirmed, CI env gap):** gateway log shows repeated `upstream request failed ... http://school-pharmacy:8098/api/v1/pharmacy/stock/low-stock` -> 502 (`.logs/gateway.log`, playwright-traces artifact `53223673668`). CI E2E job starts only auth/org/people-workforce/comms/finance-payroll/talent-hiring/work-management/gateway; it does **not** start/build/wait for `school-pharmacy` and does not set `SCHOOL_PHARMACY_URL`. Dashboard/visual-qa hits pharmacy low-stock endpoint, producing 502 console/resource failures.
  - **429 Too Many Requests (confirmed, rate-limit/test-harness):** visual-qa dashboard retry shows 1x502 + many 429 console errors; Playwright ran with 2 workers in CI while gateway enforces 120 req/min/IP (visual-qa spec notes this). Parallel sweep + retries amplify request rate.
  - **workflow.spec.ts first failure:** leave dialog remained visible after "Submit request" (expect hidden timed out). No `POST /api/v1/leave/applications` observed in people-workforce service log during the attempt window; only GET leave/types/balances/applications/holidays. Likely secondary to 429/502 storm or request never reaching service (evidence gap: no per-request URL in browser console tail; trace artifact exists but not fully parsed). Retry failed at login (`/login` after 15s) consistent with environment/rate-limit instability.
  - **Not an app-defect 502 in started services:** started service logs show no panics/crashes; work-management/finance/talent-hiring healthy. people-workforce shows repeated WARN 404 for `/internal/employees/by-user/{id}` (internal lookup) and one 403 for `/api/v1/leave/delegations` (permission) — needs follow-up but not the 502 source.
- **W3B-2 remediation (this branch):** `fix/w3b-e2e-ci-stability` adds school-pharmacy to CI E2E build/start/wait/env and sets Playwright `workers=1` in CI to reduce 429s. Local validation pending (workflow changes only; no runtime E2E stack run in this session).
- **W3B-4 (WM-DOC-01):** not started in code. Requires dedicated branch `sec/wm-doc-01-upload-intent`, schema owner + backend owner + mandatory hardening/QA reviewers, no admin override. Blocked on starting implementation after this status report; next action is to delegate concrete slice per ADR.
- **W3B-5 (WM-DOC-02):** recommendation stands (from prior audit): presigned download URLs are bearer-valid until TTL (900s) and not individually revocable post-issuance; prefer short TTL + issuance gate + server-mediated download/proxy for sensitive docs; if presigned GET remains, use immutable versioned keys and no reuse. No code change.
