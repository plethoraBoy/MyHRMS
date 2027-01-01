# Scope

What MyHRMS is (and is not) as a product. This prevents silent scope creep and
makes "proper SaaS" expectations explicit.

## Product

Multi-tenant HRMS (SaaS) with a tenant-facing HR application and a separate
platform control plane (MyHRMSAdmin). DORCAS is an ordinary tenant/workspace,
not the product name.

## In scope (current platform)

- **Identity & access:** login, Argon2id, JWT sessions, lockout, TOTP MFA,
  recovery codes, RBAC/permissions, audit log.
- **Tenancy:** tenant isolation by signed token claim on every tenant-owned row;
  per-tenant logical DB routing (shared Postgres default), provisioning.
- **HR core:** organizations/departments, employees (lifecycle/history/transfer),
  leave (types/balances/apply/approve), attendance, onboarding.
- **HR operations:** payroll, recruitment, performance, learning, expenses,
  service desk, projects, assets, documents, workforce planning.
- **Platform control plane:** organizations, provisioning/migrations, billing,
  modules, support, audit, settings (separate from tenant HR admin).
- **Clients:** web (Next.js/PWA) + Tauri native shell; same gateway/auth/tenancy.
- **Quality/SaaS foundations:** CI checks, OpenAPI contract drift gate, link
  validation, security hardening baseline, backups/DR scripts.

## Partially implemented / constrained

Tracked honestly in `IMPLEMENTATION_CHECKLIST.md` and `docs/audit/*`:
- No email/SMS/push delivery channel (in-app notifications only).
- No S3-compatible document binary storage (binaries in tenant DB pending S3).
- No Kubernetes production manifests beyond `deploy/k8s` scaffold.
- Access tokens stateless until expiry (refresh-family revocation exists).
- Some modules have JSON/form builders, not drag-and-drop canvases.
- CRM/Warehouse screens are reference/static until wired to real endpoints.

## Out of scope / not to invent

- Replacing the existing architecture or creating a second HRMS project.
- Trusting client-supplied tenant identity or weakening auth/RBAC.
- Silent feature removal to satisfy builds.
- Claiming compliance/certification (SOC2/ISO/HIPAA) without evidence.
