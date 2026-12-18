-- AI usage metering: one counter per tenant per calendar month, so the
-- monthly quota no longer depends on audit-log retention and can be read
-- without scanning audit history. Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS org.ai_usage (
    tenant_id  uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    period     date NOT NULL, -- first day of the month
    calls      bigint NOT NULL DEFAULT 0 CHECK (calls >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, period)
);

-- Backfill the current month from the audit history used by the previous
-- audit-log-based counter, so deploying this migration does not silently
-- reset an already-consumed quota. Re-running keeps the live counter
-- (ON CONFLICT DO NOTHING) and never double counts.
INSERT INTO org.ai_usage (tenant_id, period, calls)
SELECT tenant_id, date_trunc('month', now())::date, count(*)
FROM shared.audit_logs
WHERE action LIKE 'ai.%'
  AND created_at >= date_trunc('month', now())
GROUP BY tenant_id
ON CONFLICT (tenant_id, period) DO NOTHING;
