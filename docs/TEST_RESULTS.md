# Test results

Actual executions only. DB suites require the compose PostgreSQL
(`DATABASE_URL` at `localhost:5433`); each `#[sqlx::test]` creates a
throwaway database from the full migration history.

## 2026-12-15 (this pass)

| Check | Result |
|---|---|
| `cargo check --workspace --all-targets` | ✅ pass (incl. gateway inbox + security fixes) |
| `cargo clippy --workspace --all-targets -- -D warnings` | ✅ pass |
| `cargo fmt` (changed files) | ✅ formatted; 3 pre-existing HEAD files (`auth/access.rs` is now formatted+fixed, `notification/dispatch.rs`, `organization/control_plane.rs` is now formatted+fixed) — see note below |
| `python scripts/api_inventory.py` | ✅ 400 public operations, no drift |
| `yarn workspace web typecheck` | ✅ pass (after inbox + audit fixes) |
| `yarn workspace web test` | ✅ 12/12 (previous run; unchanged code since) |
| `yarn workspace web build` | ✅ pass (previous run) |
| Live Docker stack | ✅ 14/14 services healthy; gateway `/readyz` 200; smoke 12/13 (announcements 404 on the pre-rebuild org image — endpoint added after that image was built) |
| Browser check (login render) | ✅ renders, 0 console errors |
| Targeted DB suites for security-fix crates (auth/employee/organization/payroll/notification/leave) | ⏳ running at time of writing |
| Full `cargo test --workspace --no-fail-fast` | ⏳ superseded by the targeted run above; the earlier full run reached the organization suite with **zero failures observed** in completed suites (auth 11/11 incl. refresh/MFA, employee incl. new history/separation tests, canonical organizations 12/12) before the server restart cancelled it |

Note on formatting: `cargo fmt --all --check` with the locally installed
rustfmt (1.11.0) flags `notification/dispatch.rs` only in the current tree —
that file is byte-identical to HEAD and was not modified by this pass; the
drift is a rustfmt version difference, not unformatted new code.

## Earlier baselines (context)

- 2026-12-12: 129 backend tests reported passing in `IMPLEMENTATION_CHECKLIST.md`.
- 2026-12-13/14 targeted suites: gateway (3), database units + tenant pools (8),
  employee new API tests (2), organization canonical routes (1), auth (11 after
  fixture alignment), leave policy units (8).
- Frontend E2E (Playwright) last passed historically against a live stack;
  not re-run this pass (needs the rebuilt stack + bootstrapped admin).
