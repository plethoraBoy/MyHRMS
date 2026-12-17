-- Guarded integrity constraints from the 2026-12-17 schema audit
-- (docs/audit/DATABASE_REVIEW.md sections 5-7).
--
-- Each block applies the constraint only when existing data satisfies it.
-- A dirty production database gets a NOTICE with the cleanup hint instead of
-- a failed startup; the audit documents what still needs manual cleanup.

-- Platform default rows (tenant_id IS NULL) are not deduplicated by
-- UNIQUE (tenant_id, name) because NULLs compare distinct in PostgreSQL.
-- Without these, ON CONFLICT DO NOTHING seeds are not idempotent.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM auth.roles WHERE tenant_id IS NULL GROUP BY name HAVING count(*) > 1) THEN
        RAISE NOTICE 'skipping roles_platform_default_name_uq: duplicate platform-default role names exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS roles_platform_default_name_uq
            ON auth.roles (name) WHERE tenant_id IS NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM leave.leave_types WHERE tenant_id IS NULL GROUP BY code HAVING count(*) > 1) THEN
        RAISE NOTICE 'skipping leave_types_platform_default_code_uq: duplicate platform-default leave type codes exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS leave_types_platform_default_code_uq
            ON leave.leave_types (code) WHERE tenant_id IS NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM recruit.stages WHERE tenant_id IS NULL GROUP BY key HAVING count(*) > 1) THEN
        RAISE NOTICE 'skipping stages_platform_default_key_uq: duplicate platform-default stages exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS stages_platform_default_key_uq
            ON recruit.stages (key) WHERE tenant_id IS NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM perf.competencies WHERE tenant_id IS NULL GROUP BY name HAVING count(*) > 1) THEN
        RAISE NOTICE 'skipping competencies_platform_default_name_uq: duplicate platform-default competencies exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS competencies_platform_default_name_uq
            ON perf.competencies (name) WHERE tenant_id IS NULL;
    END IF;
END $$;

-- Salary history: two rows for the same employee and effective date, or
-- overlapping effective ranges, make payroll pick a value arbitrarily.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM payroll.employee_salaries
        GROUP BY tenant_id, employee_id, effective_from HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'skipping employee_salaries_tenant_employee_from_uq: duplicate effective dates exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS employee_salaries_tenant_employee_from_uq
            ON payroll.employee_salaries (tenant_id, employee_id, effective_from);
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM payroll.employee_salaries a
        JOIN payroll.employee_salaries b
          ON a.id < b.id
         AND a.tenant_id = b.tenant_id
         AND a.employee_id = b.employee_id
         AND daterange(a.effective_from, a.effective_to, '[]')
             && daterange(b.effective_from, b.effective_to, '[]')
    ) THEN
        RAISE NOTICE 'skipping employee_salaries_no_overlap: overlapping salary periods exist';
    ELSE
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'employee_salaries_no_overlap'
        ) THEN
            ALTER TABLE payroll.employee_salaries
                ADD CONSTRAINT employee_salaries_no_overlap
                EXCLUDE USING gist (
                    tenant_id WITH =,
                    employee_id WITH =,
                    daterange(effective_from, effective_to, '[]') WITH &&
                );
        END IF;
    END IF;
END $$;

-- School: the human-facing case number must be unique per tenant.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM school.op_cases
        GROUP BY tenant_id, case_number HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'skipping school_op_cases_tenant_case_number_uq: duplicate case numbers exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS school_op_cases_tenant_case_number_uq
            ON school.op_cases (tenant_id, case_number);
    END IF;
END $$;

-- A student can be actively enrolled only once per academic year.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM school.student_enrollments
        WHERE status = 'active'
        GROUP BY tenant_id, student_id_ref, academic_year_id HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'skipping student_enrollments_active_uq: duplicate active enrollments exist';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS student_enrollments_active_uq
            ON school.student_enrollments (tenant_id, student_id_ref, academic_year_id)
            WHERE status = 'active';
    END IF;
END $$;
