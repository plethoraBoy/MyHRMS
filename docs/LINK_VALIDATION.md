# Link Validation

Automated link checking for MyHRMS. The checker is
`scripts/check-links.mjs`: a dependency-free Node script so it runs on every
runner without an install step.

## Commands

```bash
node scripts/check-links.mjs                  # internal links (fast, default)
node scripts/check-links.mjs --external       # internal + external URLs
node scripts/check-links.mjs --external-only  # external URLs only
node scripts/check-links.mjs --json           # machine-readable report
node scripts/check-links.mjs --root <dir>     # scan another tree (fixtures/tests)
```

Useful flags for external runs: `--timeout-ms` (default 15000),
`--retries` (default 2), `--concurrency` (default 6).

The script exits `1` when a genuine broken link is found, `0` otherwise.

## What is checked

| Category | Source | Validation |
|---|---|---|
| App routes | `href`, `href:`, `router.push/replace`, `redirect`, `location.href` literals in `apps/web/src` | Matched against the real App Router tree (`apps/web/src/app/**/page.*`) |
| Navigation | `apps/web/src/lib/navigation/items.ts` | Covered by the app-route scan |
| Markdown links | Every `*.md` / `*.mdx` file | Root-absolute targets must be a route or public asset; relative targets must exist |
| Public assets | `/icon.svg`, `/avatars/*`, `/manifest.webmanifest`, … | Must exist under `apps/web/public` |
| External URLs | `http(s)` links in Markdown | HEAD (GET fallback) with redirects, timeout, retries |

Dynamic route segments (`[id]`, `[...slug]`, `[[...slug]]`) are compiled into
wildcard patterns, so a link such as `/platform/support/tickets/123` matches
`/platform/support/tickets/[ticketId]`. Template literals
(`` `/employees/${id}` ``) are normalized to a placeholder segment before
matching.

## Deliberate scope decisions

- **API paths** (`/api/...`, `/openapi`, `/healthz`, `/readyz`, `/metrics`) are
  not app routes. They are skipped here and validated by the OpenAPI drift
  check (`python scripts/api_inventory.py`), which compares the routers with
  the committed contracts.
- **Authenticated pages** are exercised by the Playwright E2E suite; the link
  checker validates their URL exists in the route tree rather than trying to
  log in.
- **Design-system components** (`packages/ui`) are not scanned for route
  literals: they receive `href` values from callers, so a documented example
  such as `/auth/figma` is not a navigation claim. The consuming app source is
  scanned instead.
- **Pure anchors** (`#section`) and `mailto:`/`tel:`/`data:` targets are not
  checked yet.

## External URL policy

- Checked: every `http(s)` URL in Markdown (deduplicated), with up to 2 retries
  on network errors and 5xx responses, 15s timeout, redirects followed, and a
  concurrency of 6.
- **Failure**: DNS/connection errors, timeouts, `404`, `410`, and `5xx` after
  retries.
- **Restricted, reported but not failed**: `401`, `403`, `429` (and `405`/`501`
  after a GET fallback). The server is reachable but refuses automated clients;
  treating that as "broken" would be wrong.
- Excluded only for local development URLs (`localhost`, `127.0.0.1`, `::1`)
  and RFC 2606 reserved domains (`example.com/org/net`, `.invalid`, `.test`,
  `.local`). The current repository contains exactly one such URL
  (`http://localhost:3000`).

## CI behavior

- `.github/workflows/ci.yml` → `links` job runs on every push and pull request:
  internal validation first, then the external pass.
- `.github/workflows/link-audit.yml` runs the external audit weekly (Monday)
  and on demand, to catch URLs that go away after they were added.
- Failures are real failures. The checker is never run with
  `continue-on-error`, and no `|| true` is used.

## How to fix a failure

1. Read the report: `FAIL <file>:<line> <target> — <reason>`.
2. Internal route: open the target in the app or fix the `href` to an existing
   route (see `apps/web/src/app`).
3. Public asset: add the file under `apps/web/public` or correct the path.
4. Markdown relative link: fix the path (case-sensitive on Linux runners).
5. External URL: open it in a browser. If it is genuinely gone, replace it with
   the current canonical URL or remove the reference. If it is blocked by the
   server (403/429), the checker already treats it as restricted.

Do not remove a link just to silence the checker, and do not add exclusions
without documenting the technical reason here.

## Verifying the checker itself

```bash
# temporary fixture with a broken route, a missing file and a dead domain
node scripts/check-links.mjs --root <fixture>                          # exits 1
node scripts/check-links.mjs --root <fixture> --external-only --retries 0  # exits 1
node scripts/check-links.mjs                                           # real repo: exits 0
```

The fixture must be removed afterwards. This verification was run when the
checker was introduced: it detected `/route-that-does-not-exist`,
`./missing.md` and `https://definitely-not-a-real-domain-91237.com`, and the
real repository passed.
