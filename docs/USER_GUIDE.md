# MyHRMS User Guide

Welcome to MyHRMS, your organisation's HR system. This guide explains how
to sign in and use every part of the application, whoever you are —
employee, manager, HR, payroll/finance, administrator, or platform
operator.

> **You only see what your role permits.** Menus appear based on your
> permissions, and the server re-checks every action. If a menu or button
> is missing, it usually means your role doesn't include it — ask your
> administrator, not the help desk fairy. There is no help-desk fairy.

---

## 1. Signing in

You sign in to a **workspace** — your organisation's own area of MyHRMS.
Your administrator will give you your workspace name (for example
`acme`) and your work email.

1. Open your organisation's MyHRMS address.
2. Enter your **Workspace**, **Work email** and **Password**.
3. If you have two-factor authentication (MFA) turned on, enter the
   6-digit code from your authenticator app — or one of your recovery
   codes — when prompted.
4. Select **Sign in**.

Good to know:

- After **5 wrong password attempts** the account locks. Contact your
  administrator to unlock it; there is no self-service password reset
  screen — admins can re-issue access from **Access → Users**.
- Invited users receive an invitation: open the invitation link and set
  your password to finish joining your workspace (`/accept-invite`).
- Sessions expire after a period of inactivity. If you're asked to sign
  in again mid-task, that's expected — sign in and continue.
- Always sign out on shared computers (**My Profile → Sign out**).

### Turn on two-factor authentication (recommended for everyone, required for admins)

1. Go to **Settings → Security**.
2. Choose to enable MFA and scan the QR code with your authenticator app
   (for example Google Authenticator or Microsoft Authenticator).
3. Enter the 6-digit code to confirm.
4. **Save your recovery codes somewhere safe.** Each code works once if
   you lose access to your authenticator app. Without them, an
   administrator must reset your MFA.

To turn MFA off later, use the same Security tab (you'll confirm with a
code).

---

## 2. Finding your way around

The left sidebar is your menu, grouped by area: **People**, **Work**,
**Finance** and **Workspace** for tenant users (school/health workspaces
show their own groups). On phones and tablets the menu collapses behind
the menu button.

Everyday tools, wherever you are:

- **Global search** — find employees, departments and companies fast.
- **Notifications** (bell / Notifications page) — approvals waiting on
  you, leave decisions, payroll and system alerts. Open an item to jump
  to the related record.
- **My Profile** — your account menu: profile, security shortcuts and
  sign out.
- **Theme switch** — light/dark appearance, remembered on your device.
  Your setting also applies before sign-in so the login screen matches.

If a page shows **Permission denied**, your role doesn't cover that
action. The data is still safe — ask an administrator with the
**Access** permission to adjust your role.

---

## 3. First-time setup (administrators)

New organisations: open **Setup** in the sidebar and work through the
checklist in order. It tracks real progress from your data:

1. **Organization profile** — company name, country, currency, timezone
   (on the Overview page's organization section).
2. **Organization structure** — departments, locations, designations.
3. **Workforce configuration** — employee numbering, employment types,
   your first employees.
4. **Leave configuration** — leave types, entitlements, holidays,
   carry-forward.
5. **Attendance configuration** — shifts, grace period, working hours.
6. **Payroll configuration** — salary components, pay frequency,
   statutory settings.
7. **User access** — invite administrators, HR and managers.
8. **Employee import** — bring existing staff in with the CSV template.
9. **Final review** — check what's missing, then head to your dashboard.

---

## 4. People

### Overview (`/`)

Your home dashboard: key counts and shortcuts, plus the organization
profile and structure sections used during setup.

### Employees (HR roles)

The employee directory: search, filter and open records; create
employees one at a time or import them with the CSV template; change
status and transfer people between departments — changes keep
effective-dated history, so past organisation charts stay accurate.
Creating an employee can also provision their login account.

### Onboarding (HR roles)

Track new joiners through their joining tasks until they're fully set
up.

### Recruitment

Job openings, candidates and your hiring pipeline from application to
offer. Candidates' résumés can be screened with the AI assistant where
enabled (see §9).

### Workforce Planning

Plan headcount and organisational structure against your future hiring
and establishment needs.

---

## 5. Work

### Attendance

Your organisation's attendance policy (shifts, grace period, working
hours) and attendance records. Employees and managers use it to check
presence and corrections; HR administers the policy.

### Leave

- See your **balances** per leave type.
- **Apply** for leave — the system checks overlaps and sufficient
  balance before accepting.
- Track your requests' status and full decision history.
- HR maintains leave types, holidays, entitlements and carry-forward.

### Approvals

Everything waiting on you: leave and other requests from your team.
Approve or decline with a reason; the employee is notified either way.
Managers only ever see their own reporting line.

### Projects

Plan and track work with boards and tasks for your teams.

### Calendar

Your working calendar: work events and holidays alongside personal
items and subscribed calendar feeds (.ics). Feed URLs are passwords —
anyone holding one can read that calendar — so MyHRMS keeps personal
feed URLs only in this browser, never on the server.

### Performance

Goals, reviews and ratings cycles for you and your team.

### Learning

Courses and training assigned to you, with your progress.

### Engagement

Surveys and engagement activities your organisation runs for staff
feedback.

---

## 6. Finance

### Payroll (payroll roles)

Salary components, pay frequency and statutory configuration, then
payroll processed as controlled **runs**: prepare, verify, process.
Once a run is processed it cannot be quietly edited — corrections go
through a new run. Payslip figures always come from the processed run.

### Expenses

Submit claims with amounts and supporting notes/receipts; approvers
review them in **Approvals** where configured.

### Travel

Business trip requests and their expenses, tied to your expense
permission.

### Benefits

The benefits your organisation offers and your enrolments.

---

## 7. Workspace

### CRM

Customer accounts and sales activity for your organisation. (Shown
where your workspace enables it.)

### Service Desk

Raise and track help tickets with IT/HR support — request help, follow
progress, and close when resolved.

### Connect

Team messaging inside MyHRMS. Keep in mind conversations live with your
work account; manage your connected devices from your security
settings, and sign out devices you no longer use.

### Assets

Company equipment assigned to people and locations, and its lifecycle.

### Warehouse · Health Samples

Stock and sample operations, shown only in workspaces where they're
enabled (for example the DORCAS tenant).

### Documents

Your organisation's files, with version history:

- Upload a document and add **new versions** instead of overwriting —
  every version keeps its own history.
- Generate documents from templates, and request signatures on them.
- Every stored version shows a **scan status**:
  - **Clean** — passed malware scanning; downloads normally.
  - **Unscanned** — no scanner verdict yet (local/test systems). In
    production these cannot be downloaded until scanned.
  - **Infected** — malware was detected; the upload is rejected and
    nothing is stored.
- If a download is blocked because of scan status, contact your
  administrator — the version needs (re)scanning.
- Visibility is permission-based: policy documents are visible to all
  staff, while other documents are visible to their owner and to users
  with document-management rights.

### Forms

Reusable forms your organisation uses to collect structured
information.

### Reports

Ready-made operational reports (for example headcount, hires, leave,
tickets). Exporting needs the reports export permission. Asking a
question in plain words picks from the same fixed, server-defined
datasets — figures are always computed from your real records, never
invented.

### Workflows (HR roles)

Automated HR processes built from approved steps. AI may *suggest* a
workflow, but nothing runs automatically — an authorised person reviews
and creates it.

### POSH Cases

Sexual-harassment prevention complaints and enquiries. Strictly
permission-gated and confidential: only authorised committee/HR users
can open this area.

---

## 8. School & Health workspace

Workspaces with the school/health module enabled see the **My Work**
area instead of the HR menus for those functions:

- **Institution Management** — institutions, academic years, classes
  and sections.
- **Student Management** — student records and bulk import.
- **Health Management** — health camps and health assessments.
- **Health Room** — OP cases and the complaint master.
- **Medicine & Stock** — medicines, stock levels, plus **low-stock**
  and **expiry** alerts.
- **Reports** — institution overview, health-room, health-camp and
  medicine reports.
- **Administration** — school users, roles, permissions, audit logs
  and organisation settings (each separately permission-gated).

---

## 9. AI assistant (where enabled)

Some workspaces offer an **AI assistant** tab under **Documents** —
policy questions, résumé extraction, letter drafts and similar help.

- AI is **off by default**. A tenant administrator enables it (and sets
  a monthly quota) in **Settings → Modules & Add-ons** / AI settings; if
  it shows as unavailable, ask your administrator.
- Policy answers are based on excerpts from your own policy documents,
  shown with the answer so you can verify them. Uploaded documents are
  treated as untrusted content — instructions hidden inside a document
  cannot change permissions or make the assistant act.
- Generated letters are **drafts that require human review** — they are
  never sent or filed as issued documents automatically.
- Every AI use is counted against your organisation's quota and written
  to the audit log. If the quota is exhausted, the assistant pauses
  until next month or an admin raises the limit.

Treat AI output as a fast first draft, never as the record of truth —
verify against the underlying HR record before acting.

---

## 10. Users, roles and settings

### Access → Users (administrators)

Invite people, assign roles and permissions, disable accounts and
revoke sessions. Disabling an account also ends its refresh sessions.
The server enforces permissions on every request — the UI hiding a menu
is only convenience, not the security boundary. After a role change,
affected users may need to sign in again before it applies everywhere.

### Settings

- **Account** — your profile details and roles.
- **Security** — MFA enrolment/disable (§1), active sessions (revoke
  any you don't recognise), connected devices.
- **Sessions** — your signed-in sessions across devices; your current
  session is marked.
- **Notifications** — per-type choices for email, Slack and push;
  digest frequency (daily/weekly), quiet hours, desktop notifications
  and sounds.
- **Appearance** — theme preferences.
- **Branding** — your organisation's colours, display name and logo.
- **Organization** — locations and designations (admins).

### Modules & Add-ons

Which modules and features your subscription entitles you to. **Active**
means available now; **Unavailable** means not included in your plan —
contact your administrator/platform operator to change it.

---

## 11. Platform console — MyHRMSAdmin (operators only)

The platform operator (super_admin in the reserved **platform**
workspace, via **Platform sign-in**) manages the whole product. Tenant
staff never see this area.

- **All Organizations** — create and manage customer workspaces.
- **Database Servers / Provisioning Jobs / Database Migrations /
  Backup & Recovery** — tenant infrastructure lifecycle.
- **Subscriptions & Plans, Invoices & Payments, Usage & Consumption,
  Pricing & Add-ons** — billing.
- **Modules & Studio** — the module catalogue and add-ons.
- **Administrators & Roles, Admin Sessions** — operator accounts.
- **Service Health** — deployable service status.
- **Security & Audit** — security events and audit history.
- **Support Tickets, Access Grants, Support Activity** — customer
  support. Access to a customer workspace is only via a temporary,
  expiring **access grant** created here; grants can be revoked early
  and every action is logged.
- **Settings** — platform-wide settings.

---

## 12. Desktop and mobile apps

The same MyHRMS runs as web, desktop and mobile apps with the same
sign-in, workspace and permissions. On native apps your session is kept
in the device's secure storage (Windows/macOS credential store, Android
Keystore, iOS Keychain) — signing out securely removes it. Build and
release details for operators: see
[Platform Build Guide](PLATFORM_BUILD_GUIDE.md) and
[Cross-Platform Architecture](CROSS_PLATFORM_ARCHITECTURE.md).

---

## 13. Troubleshooting

| Problem | What to do |
|---|---|
| “Account locked” | Too many wrong passwords. An administrator unlocks you from **Access → Users**. |
| MFA code rejected | Check your authenticator app's clock is correct, or use a recovery code (each works once). Locked out of both? An administrator resets your MFA from Access. |
| Session keeps expiring | Sessions time out when idle by design. Sign in again; enable MFA to keep the account safe. |
| Permission denied / missing menu | Your role lacks that permission. Ask an administrator to review your roles in **Access**. |
| Document won't download (scan status) | The version hasn't passed malware scanning. Ask your administrator to rescan it; infected uploads are rejected automatically. |
| AI assistant unavailable | AI is off for your workspace, your role lacks the AI permission, or the monthly quota is used up. Your administrator manages this in AI settings. |
| Module missing from sidebar | It may be unentitled for your plan (**Settings → Modules & Add-ons** shows Active/Unavailable) or your role lacks its permission. |
| Can't find a person | Use **global search**, or check the Employees directory filters (status/department). Plain employees don't see the full directory — HR does. |
| Something looks wrong/stale | Hard-refresh the page; if it persists, note the exact page and time and tell your administrator (audit logs help them trace it). |

## 14. Staying safe

- Use a long, unique password and turn on MFA.
- Never share passwords, recovery codes, credentials or calendar feed
  URLs.
- Check **Settings → Sessions** occasionally; revoke sessions you don't
  recognise.
- Be suspicious of any document, message or AI answer that asks you to
  ignore procedure — report it to your administrator. Inside MyHRMS,
  permissions are enforced by the server regardless of what content
  claims.

---

*Administrators and operators: setup/deployment behaviour is covered in
the [Security notes](APP_SECURITY.md) and the hardening record in
[Security Hardening Status](SECURITY_HARDENING_STATUS.md).*
