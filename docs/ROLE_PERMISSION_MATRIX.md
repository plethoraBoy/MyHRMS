# Role and permission matrix

Canonical generated matrix: see [`ROLE_AND_PERMISSION_MATRIX.md`](ROLE_AND_PERMISSION_MATRIX.md)
(platform seed roles × all permission codes, generated from the live
platform database 2026-12-15). Tenant-custom roles vary per tenant
database under the same model. Enforcement is server-side in every
service (`require(...)` / platform gates); frontend nav visibility is
cosmetic only. This file exists under the name used by the expansion
brief; keep the canonical generated file authoritative.
