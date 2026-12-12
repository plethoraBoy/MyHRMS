-- Backstop for the application-level overlap check: two concurrent requests
-- could both pass it and be approved for the same days. The exclusion
-- constraint makes overlapping active leave impossible at the storage layer.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE leave.leave_requests
    ADD CONSTRAINT leave_requests_no_overlap
    EXCLUDE USING gist (
        tenant_id WITH =,
        employee_id WITH =,
        daterange(start_date, end_date, '[]') WITH &&
    )
    WHERE (status IN ('pending', 'approved'));
