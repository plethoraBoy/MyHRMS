-- School Reporting: export job tracking
CREATE SCHEMA IF NOT EXISTS school;
CREATE TABLE school.report_exports (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    report_type    text NOT NULL,
    format         text NOT NULL DEFAULT 'csv',
    status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
    download_url   text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    completed_at   timestamptz
);
CREATE INDEX school_report_exports_tenant_idx ON school.report_exports (tenant_id);
CREATE INDEX school_report_exports_tenant_status_idx ON school.report_exports (tenant_id, status);
