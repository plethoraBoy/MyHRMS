---
name: myhrms-rust-nextjs-quality
description: Apply MyHRMS Rust+Next.js quality gates and change discipline. Use when implementing/fixing backend or frontend code and before declaring work done.
---

# MyHRMS Rust + Next.js Quality

## Repo conventions
- Monorepo: `apps/web` (Next.js 16 App Router), `packages/ui|shared|api-client`, `backend/` (Axum/Tokio/SQLx), Postgres/Redis.
- Keep existing architecture; no duplicate API clients/auth stores/UI libraries.
- TS/React: App Router conventions, client components only where needed, `@/` imports inside `apps/web`.
- UI: follow `packages/ui/AGENTS.md` (Daylight tokens, composite type utilities, `cx()`).
- Rust: workspace edition 2024; `cargo fmt`; Clippy clean under `-D warnings`.

## Required validation (run what applies)
```bash
yarn install --immutable
yarn workspace web typecheck
yarn workspace web test
yarn workspace web build
cd backend && cargo fmt --all --check
cd backend && cargo clippy --workspace --all-targets -- -D warnings
cd backend && python ../scripts/api_inventory.py
node scripts/check-links.mjs
```
DB-backed Rust tests need `DATABASE_URL` (Postgres). Playwright E2E needs backend running.

## Delivery rules
- No feature removal/route removal/test suppression to make build pass.
- No mock replacement for real API calls; no inert routes/buttons.
- Report pass/fail only with command evidence.
