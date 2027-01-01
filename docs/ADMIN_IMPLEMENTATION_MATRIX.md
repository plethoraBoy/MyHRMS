# Admin (Platform Control Plane) Implementation Matrix

Status of the MyHRMSAdmin / platform control plane (`/platform/*`). The control
plane is separate from tenant HR administration (AGENTS.md rule).

Status: ✅ implemented · 🟡 partial · ⬜ not started.

| Capability | Status | Notes |
|---|---|---|
| Platform login / session | ✅ | Separate platform auth surface |
| Organizations list/detail/create | ✅ | Tenant provisioning records |
| Tenant lifecycle (suspend/reactivate) | ✅ | |
| Migrations / provisioning operations | ✅ | |
| Billing periods / payments | ✅ | |
| Modules / entitlements | ✅ | Enable/validation |
| Support tickets / access grants | ✅ | |
| Audit explorer | ✅ | Platform audit views |
| Service health / monitoring | ✅ | Health probes; compose DNS names |
| Settings / platform config | ✅ | |
| API/OpenAPI surface (`/platform/api/v1/*` rewrite) | ✅ | Gateway rewrite documented |
| SSO (Entra) entry points | 🟡 | Depends on deployment IdP config |
| Fine-grained platform IAM roles | 🟡 | Role/permission model exists; review per release |

Evidence sources: `IMPLEMENTATION_CHECKLIST.md`, `docs/SECURITY_HARDENING_STATUS.md`,
router/OpenAPI inventory, and CI. Re-verify with a live stack before release.
