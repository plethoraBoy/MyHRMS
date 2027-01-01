# Cargo audit waivers

Date: 2026-01-01 (session)
Source: `docs/verification/cargo_audit.log`

## RUSTSEC-2026-0543 — chrono 0.4.46 (unmaintained)
- Advisory: RUSTSEC-2026-0543 "chrono is unmaintained" (2026-09-14)
- Crate: `chrono 0.4.46`
- Direct/transitive: transitive (widely used by workspace services/shared crates)
- Reachability: chrono is used for timestamps/date handling in APIs and DB models; advisory is maintenance status, not a memory-safety CVE.
- Fix attempt: `cargo audit` reports "No fixed upgrade is available!" No drop-in fixed chrono release.
- Mitigation: pin/monitor; evaluate migration to `time`/`jiff` in a dedicated change (API surface touches many services). No suppression added.
- Status: **UPSTREAM-BLOCKED / ACCEPTED (temporary)**
- Expiry: 2026-04-01
- Owner: backend/platform

## ecdsa 0.17.0 (yanked)
- Advisory: yanked crate version
- Crate: `ecdsa 0.17.0` (transitive via `jsonwebtoken -> p256 -> ecdsa`)
- Reachability: JWT verification/signing path uses jsonwebtoken; ecdsa is pulled by p256 dependency chain. No direct use in our code.
- Fix attempt: no safe in-tree upgrade applied in this session (requires jsonwebtoken/p256 chain update and compatibility testing).
- Mitigation: track upstream jsonwebtoken/p256/ecdsa releases; upgrade in dedicated tested PR.
- Status: **UPSTREAM-BLOCKED / ACCEPTED (temporary)**
- Expiry: 2026-04-01
- Owner: backend/security

## Re-run
- After fixes: re-run `cargo audit` and update this file + `docs/verification/cargo_audit.log`.
