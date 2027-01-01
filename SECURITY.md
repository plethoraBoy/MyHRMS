# Security Policy

## Supported Versions

Security updates are provided for the following versions of MyHRMS:

| Version | Supported          |
| ------- | ------------------ |
| 5.1.x   | :white_check_mark: |
| 5.0.x   | :x:                |
| 4.0.x   | :white_check_mark: |
| < 4.0   | :x:                |

Only the latest patch release of each supported minor version receives fixes.
Older versions are supported on a best-effort basis only.

## Reporting a Vulnerability

**Please do not open public GitHub issues for security vulnerabilities.**

Instead, report privately using one of the following:

- **GitHub Security Advisories:** [Report a vulnerability](https://github.com/plethoraBoy/MyHRMS/security/advisories/new)
- **Email:** `<security@your-org.com>` (PGP key: `<link or fingerprint>`)

### What to include

- A clear description of the issue and its potential impact
- Steps to reproduce (proof-of-concept, request/response, or screenshots)
- Affected version(s) and environment (OS, browser, deployment type)
- Any suggested mitigation

### What to expect

| Stage | Target timeframe |
| ----- | ---------------- |
| Initial acknowledgement | within **<2 business days>** |
| Triage & severity assessment | within **<5 business days>** |
| Fix or mitigation for critical/high issues | within **<30 days>** |
| Fix for medium/low issues | next scheduled release |

We will keep you informed at each stage. If a report is **accepted**, we will:

- Credit you in the release notes (unless you prefer to remain anonymous)
- Coordinate disclosure timing with you — typically after a fix is released

If a report is **declined**, we will explain our reasoning and, where applicable,
suggest an alternative channel.

## Scope

**In scope:**
- Authentication, authorization, and session management
- Access control between tenants/roles (e.g., employee vs. manager vs. admin)
- Handling of PII and payroll data at rest and in transit
- Injection, SSRF, XSS, CSRF, and similar web vulnerabilities
- Dependency and supply-chain issues affecting MyHRMS

**Out of scope:**
- Vulnerabilities in third-party services we do not control
- Self-XSS or issues requiring physical access to a user's device
- Social engineering of employees
- Reports from automated scanners without a demonstrated impact
- Missing security headers without an exploitable scenario
- Denial of service via volumetric attacks

## Safe Harbor

We consider security research conducted in good faith under this policy to be
authorized. We will not pursue legal action against researchers who:

- Avoid privacy violations, data destruction, and service disruption
- Only test against accounts and data they own or have explicit permission to use
- Report findings promptly and do not publicly disclose before coordination

## Security Best Practices for Deployers

- Keep MyHRMS updated to a supported version
- Enforce HTTPS and HSTS in production
- Rotate secrets and API keys regularly
- Restrict admin access and enable MFA where available
- Review audit logs for unusual access to employee records
