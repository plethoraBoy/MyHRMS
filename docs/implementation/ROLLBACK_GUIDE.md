# Rollback guide

Schema and data are unchanged by this consolidation, so rollback is redeploy-only:

1. Check out the pre-consolidation commit (main @ 3868560 era or the prior feature tip).
2. `docker compose up -d --build` with the old compose (16 services return; merged containers stop).
3. No database downgrade needed: migrations 0052–0058 remain valid for old binaries
   (note: old pre-0058 binaries cannot start against a 0058 database — use binaries
   built from >= 0058 source, which all consolidation-era commits are).
4. Gateway routes in the old build point back to per-domain ports automatically.
