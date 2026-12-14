# Integration catalogue

2026-12-15. Provider-backed items are **BLOCKED** until credentials exist;
the platform never simulates a successful connection.

| Integration | Status | Surface | Notes |
|---|---|---|---|
| Outbound webhooks | COMPLETE | Studio integrations (`/platform/studio/integrations`), HMAC-signed delivery, SSRF-safe client (public-IP allowlist, DNS pinning), delivery log + retry via requeue | Credentials encrypted at rest |
| OIDC SSO | COMPLETE | `/api/v1/auth/sso/*` (config, start, callback, exchange) | Google/Microsoft/Okta-class providers; email-linking requires verified email |
| Inbound HR data import | PARTIAL | Employee CSV import/export | General import framework is roadmap Phase B |
| Calendar ICS feeds | PARTIAL | Frontend calendar merges user-pasted/Google secret ICS URLs client-side | No two-way OAuth sync; feed URLs are secrets held in the browser |
| AI HR suite | PARTIAL | `/api/v1/ai/*` (organization service), env-gated (`AI_API_URL`) | Falls back to local heuristics when unconfigured; audit-logged; never auto-decides |
| Email delivery | BLOCKED | Notification preferences persist; no sender | Needs SMTP/provider credentials; unblocks password recovery |
| SMS / push | BLOCKED | Preferences persist only | Needs provider credentials + device registration |
| E-signature providers | MISSING | In-app signature requests exist (typed signature text) | External provider (DocuSign-class) not integrated |
| Object storage (S3) | MISSING | Documents stored as `bytea` in tenant DB | Adapter is roadmap Phase E |
| SCIM 2.0 | MISSING | — | Roadmap Phase F; needs IdP spell-check against a real IdP |
| Accounting / ERP / payroll providers | MISSING | Webhook + export surfaces only | Each needs a credentialed counterpart to verify |
| Job boards / background checks | MISSING | Recruitment is self-contained | Requires vendor contracts |
| OpenTelemetry | MISSING | `traceparent` propagation + structured logs exist | No collector; metrics are Prometheus-style text endpoints only |
