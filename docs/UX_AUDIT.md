# Laws of UX audit

Reference: https://lawsofux.com (read 2026-12-09). Every law from the site is
listed; "Implemented" means a change was made in this app, "Satisfied" means the
current design already follows it, "Deliberate" explains a conscious choice,
"Future" is tracked work.

## Implemented in this pass

| Law | Change |
|---|---|
| **Hick's Law** | The sidebar went from 11 flat destinations to 4 labelled groups (People, Work, Finance, Workspace). Choices are chunked, so scanning is shorter. |
| **Miller's Law** | No group exceeds four items; forms are broken into sections (employment, login account, filters) rather than one wall of fields. |
| **Chunking** | Same grouping applies to the mobile nav (flattened) and to page toolbars (search / filter / action separated by function). |
| **Serial Position Effect** | Overview stays first and system settings stay last; the most used destinations sit at the top of each group. |
| **Peak-End Rule** | Primary mutations now confirm with a toast (employee created, leave submitted/decided, payroll processed/approved/finalized, enrolled, goal/review updates, requisition/application created). Before this, successes were silent. |
| **Doherty Threshold** | Existing skeletons cover loads, every submit button shows a pending label, and toasts give sub-400ms acknowledgement for writes. |
| **Zeigarnik Effect** | Unfinished work is visible: unread notification badge in the header, count on the Approvals tab, goal progress bars. |

## Already satisfied

| Law | How |
|---|---|
| **Aesthetic-Usability Effect** | One BoardUI token system, consistent type scale and spacing across every module; the theme designer keeps it coherent. |
| **Fitts's Law** | Interactive targets are at least 32px (`size-8`) except dense table row actions, which remain keyboard reachable; collapsed sidebar icons keep full-size hit areas and tooltips. |
| **Jakob's Law** | Conventional enterprise patterns: sidebar + topbar, data tables with filters and pagination, modals for create/edit, tabs for sub-views. |
| **Law of Common Region** | Every logical block sits in its own `SectionCard` boundary; tables and toolbars are visually contained. |
| **Law of Proximity** | Labels sit directly above their fields, actions cluster at the end of toolbars, status pills sit beside the entity they describe. |
| **Law of Similarity** | One `StatusBadge`, one `DataTable`, one `FormField` for the same jobs across modules. |
| **Law of Uniform Connectedness** | Pipeline stages, progress bars and timelines use continuous visual tracks. |
| **Von Restorff Effect** | Exactly one primary CTA per page header; destructive actions use the danger variant. |
| **Goal-Gradient Effect** | Goal progress bars and payroll run lifecycle states show how close a task is to done. |
| **Mental Model** | Domain vocabulary matches HR usage (requisition, payslip, cycle, enrollment) instead of system terms. |
| **Paradox of the Active User** | Empty states tell the user the first action; no manual is required. |
| **Selective Attention** | Search and filters sit at the top of dense tables; KPI rows highlight the few numbers HR watches. |
| **Postel's Law** | The API trims input and accepts query numbers as strings; the UI constrains dates and enumerations to valid values. |
| **Tesler's Law** | Complexity stays in the system: default leave stages, default session capacity, automatic working-day calculation, server-side authorization. |
| **Working Memory** | Server-side search and pagination mean users never must remember where something was in a long list; forms retain context between fields. |
| **Occam's Razor** | No duplicate libraries; one design system, one API client, one validation approach. |
| **Pareto Principle** | The dashboard surfaces the few metrics that drive most HR decisions (headcount, active, pending leave, departments). |
| **Cognitive Load** | Register/approve flows keep one decision per dialog; complex forms are sectioned. |
| **Choice Overload** | Filters default to "All"; select menus are plain enumerations; destructive options are not pre-selected. |
| **Law of Prägnanz** | Flat surfaces, hairline borders, no decorative noise; status is one pill, not a colour collage. |

## Deliberate or constrained

| Law | Decision |
|---|---|
| **Flow** | No global unsaved-changes guard yet; dialogs are short-lived. Tracked as future work. |
| **Parkinson's Law** | Not coercible through UI; deadlines are left to workflow modules, not invented here. |
| **Cognitive Bias** | Countered with evidence: approval history and audit logs record who decided what and when. |
| **Peak-End (end state)** | Errors keep the user in context with the message beside the field (or a role="alert" banner), never a silent failure. |

## Future

- Unsaved-changes protection for long forms (Flow).
- Toast for every remaining mutation once the remaining modules (expenses,
  documents, service desk) exist.
- Session-level task resumption for the Zeigarnik effect across devices.
