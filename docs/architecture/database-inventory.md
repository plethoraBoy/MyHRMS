# Database Inventory

## Existing Schema (backend/migrations/0001_init.sql … 0058)

### Platform database (control plane)
Schemas: `shared`, `org`

Key tables:
- `shared.outbox_events` — transactional outbox (tenant_id, aggregate_type, aggregate_id, event_type, payload, status, created_at, published_at)
- `shared.audit_logs` — audit trail (tenant_id, actor_id, action, entity_type, entity_id, metadata, created_at)
- `shared.idempotency_keys` — idempotency (tenant_id, scope, key, response, created_at)
- `org.tenants` — tenant registry (id, name, slug, status, created_at)
- `shared.tenant_databases` — per-tenant DB mapping (tenant_id, db_name, status, secret_ref, server_id, ...)
- `shared.database_servers` — database server registry
- `shared.product_modules` — module definitions (code, name, lifecycle, dependencies)
- `shared.tenant_module_assignments` — tenant module enablement
- `shared.tenant_subscription_plans` — subscriptions
- `shared.platform_audit_logs` — platform audit

### Tenant databases (business data)
Schemas: `org`, `auth`, `emp`, `leave`, `att`, `payroll`, `recruit`, `perf`, `learn`, `expense`, `servicedesk`, `onboarding`, `projects`, `shared`

Key tenant tables relevant to School Health integration:
- `auth.users` — identity (id, tenant_id, email, full_name, password_hash, status, ...)
- `auth.roles` — roles (id, tenant_id, name)
- `auth.permissions` — permission codes (code, description)
- `auth.user_roles` — user-role mapping
- `auth.role_permissions` — role-permission mapping
- `emp.employees` — employee records (id, tenant_id, user_id, employee_number, ...)

### Migration conventions
- Numbered files: `0001_init.sql` through `0058_...`
- Applied to both platform and tenant DBs at service startup
- Forward-only; never edit applied migrations
- Each service runs `sqlx::migrate!("../../migrations")`

## New School Health Tables (Tenant Schema)

All new tables live in the `school` schema within each tenant database. Every table carries `tenant_id` and is filtered by the JWT tenant claim.

Migration files to create:
- `0059_school_core.sql` — institutions, academic years, terms, classes, sections
- `0060_school_student.sql` — students, identifiers, guardians, enrollments, documents, import jobs/rows
- `0061_school_health.sql` — camps, participants, assessment types/templates/versions, assessments, results, health records, OP cases, complaints, treatments, followups
- `0062_school_pharmacy.sql` — medicines, categories, batches, locations, stock balances/transactions/receipts/issues/adjustments, alert rules

### SCHOOL CORE — `0059_school_core.sql`

```sql
CREATE SCHEMA IF NOT EXISTS school;

-- Institutions (distinct from HRMS companies/departments; one tenant may own many)
CREATE TABLE school.institutions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id),
    name         text NOT NULL,
    code         text NOT NULL,
    status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
    address_line text,
    city         text,
    state        text,
    postal_code  text,
    country_code char(2),
    phone        text,
    email        text,
    website      text,
    configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    archived_at  timestamptz,
    UNIQUE (tenant_id, code)
);
CREATE INDEX school_institutions_tenant_idx ON school.institutions (tenant_id);
CREATE INDEX school_institutions_tenant_status_idx ON school.institutions (tenant_id, status);

-- Institution contacts
CREATE TABLE school.institution_contacts (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id) ON DELETE CASCADE,
    name           text NOT NULL,
    role           text,
    phone          text,
    email          text,
    is_primary     boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_institution_contacts_inst_idx ON school.institution_contacts (tenant_id, institution_id);

-- Institution settings
CREATE TABLE school.institution_settings (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id) ON DELETE CASCADE,
    key            text NOT NULL,
    value          jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (institution_id, key)
);
CREATE INDEX school_institution_settings_inst_idx ON school.institution_settings (tenant_id, institution_id);

-- Academic years
CREATE TABLE school.academic_years (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id) ON DELETE CASCADE,
    name           text NOT NULL,
    code           text NOT NULL,
    start_date     date NOT NULL,
    end_date       date NOT NULL,
    is_active      boolean NOT NULL DEFAULT false,
    status         text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed', 'archived')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, institution_id, code),
    CHECK (end_date >= start_date)
);
CREATE INDEX school_academic_years_tenant_idx ON school.academic_years (tenant_id);
CREATE INDEX school_academic_years_inst_active_idx ON school.academic_years (tenant_id, institution_id, is_active);

-- Academic terms
CREATE TABLE school.academic_terms (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    academic_year_id uuid NOT NULL REFERENCES school.academic_years(id) ON DELETE CASCADE,
    name           text NOT NULL,
    code           text NOT NULL,
    start_date     date NOT NULL,
    end_date       date NOT NULL,
    is_active      boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (academic_year_id, code),
    CHECK (end_date >= start_date)
);
CREATE INDEX school_academic_terms_year_idx ON school.academic_terms (tenant_id, academic_year_id);

-- Classes (e.g. Grade 1, Grade 2)
CREATE TABLE school.classes (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id) ON DELETE CASCADE,
    name           text NOT NULL,
    code           text NOT NULL,
    level          integer NOT NULL DEFAULT 1,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, institution_id, code)
);
CREATE INDEX school_classes_inst_idx ON school.classes (tenant_id, institution_id);

-- Sections (e.g. Grade 1-A, Grade 1-B)
CREATE TABLE school.sections (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    class_id       uuid NOT NULL REFERENCES school.classes(id) ON DELETE CASCADE,
    name           text NOT NULL,
    code           text NOT NULL,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (class_id, code)
);
CREATE INDEX school_sections_class_idx ON school.sections (tenant_id, class_id);

-- Seed permissions for School Core (added to auth.permissions)
-- See 0063 for school permission seeding (shared across all school modules)
```

### STUDENTS — `0060_school_student.sql`

```sql
-- Students (distinct from emp.employees; students are not employees)
CREATE TABLE school.students (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id     text NOT NULL,  -- human-readable student identifier (admission number)
    first_name     text NOT NULL,
    middle_name    text,
    last_name      text NOT NULL,
    date_of_birth  date,
    gender         text CHECK (gender IN ('male', 'female', 'other', 'prefer_not_to_say')),
    admission_date date NOT NULL DEFAULT current_date,
    status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'graduated', 'withdrawn')),
    institution_id uuid REFERENCES school.institutions(id),
    class_id       uuid REFERENCES school.classes(id),
    section_id     uuid REFERENCES school.sections(id),
    academic_year_id uuid REFERENCES school.academic_years(id),
    guardian_primary_name   text,
    guardian_primary_phone  text,
    guardian_primary_email  text,
    medical_alerts text,  -- e.g. allergies, conditions (non-clinical summary; full records in health schema)
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    archived_at    timestamptz,
    UNIQUE (tenant_id, student_id)
);
CREATE INDEX school_students_tenant_idx ON school.students (tenant_id);
CREATE INDEX school_students_tenant_status_idx ON school.students (tenant_id, status);
CREATE INDEX school_students_inst_class_idx ON school.students (tenant_id, institution_id, class_id, section_id);

-- Student identifiers (additional IDs beyond student_id)
CREATE TABLE school.student_identifiers (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id) ON DELETE CASCADE,
    type           text NOT NULL,  -- e.g. 'aadhaar', 'passport', 'school_id'
    value          text NOT NULL,
    verified       boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, type, value)
);
CREATE INDEX school_student_identifiers_student_idx ON school.student_identifiers (tenant_id, student_id_ref);

-- Guardians
CREATE TABLE school.student_guardians (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id) ON DELETE CASCADE,
    name           text NOT NULL,
    relationship   text NOT NULL,
    phone          text,
    email          text,
    address        text,
    is_primary     boolean NOT NULL DEFAULT false,
    can_pick_up    boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_student_guardians_student_idx ON school.student_guardians (tenant_id, student_id_ref);

-- Enrollments (effective-dated enrollment history)
CREATE TABLE school.student_enrollments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES school.academic_years(id),
    class_id       uuid REFERENCES school.classes(id),
    section_id     uuid REFERENCES school.sections(id),
    enrolled_from  date NOT NULL,
    enrolled_to    date,
    status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'withdrawn')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (enrolled_to IS NULL OR enrolled_to >= enrolled_from)
);
CREATE INDEX school_student_enrollments_student_idx ON school.student_enrollments (tenant_id, student_id_ref);

-- Student documents (references to document service; metadata only)
CREATE TABLE school.student_documents (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id) ON DELETE CASCADE,
    name           text NOT NULL,
    category       text NOT NULL,
    mime_type      text NOT NULL,
    size_bytes     bigint NOT NULL,
    storage_ref    text NOT NULL,  -- signed URL reference (short-lived)
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_student_documents_student_idx ON school.student_documents (tenant_id, student_id_ref);

-- Import jobs
CREATE TABLE school.student_import_jobs (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    file_name      text NOT NULL,
    status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'validating', 'completed', 'failed', 'partially_completed')),
    total_rows     integer NOT NULL DEFAULT 0,
    valid_rows     integer NOT NULL DEFAULT 0,
    error_rows     integer NOT NULL DEFAULT 0,
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    completed_at   timestamptz
);
CREATE INDEX school_student_import_jobs_tenant_idx ON school.student_import_jobs (tenant_id);

-- Import rows (row-level validation results)
CREATE TABLE school.student_import_rows (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    import_job_id  uuid NOT NULL REFERENCES school.student_import_jobs(id) ON DELETE CASCADE,
    row_number     integer NOT NULL,
    data           jsonb NOT NULL DEFAULT '{}'::jsonb,
    is_valid       boolean NOT NULL DEFAULT false,
    errors         jsonb NOT NULL DEFAULT '[]'::jsonb,
    student_id_ref uuid REFERENCES school.students(id),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_student_import_rows_job_idx ON school.student_import_rows (tenant_id, import_job_id);
```

### HEALTH — `0061_school_health.sql`

```sql
-- Health camps
CREATE TABLE school.health_camps (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id),
    name           text NOT NULL,
    code           text NOT NULL,
    camp_date      date NOT NULL,
    start_time     time,
    end_time       time,
    location       text,
    status         text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
    academic_year_id uuid REFERENCES school.academic_years(id),
    class_id       uuid REFERENCES school.classes(id),
    section_id     uuid REFERENCES school.sections(id),
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    completed_at   timestamptz,
    UNIQUE (tenant_id, code)
);
CREATE INDEX school_health_camps_tenant_idx ON school.health_camps (tenant_id);
CREATE INDEX school_health_camps_inst_date_idx ON school.health_camps (tenant_id, institution_id, camp_date);

-- Camp participants
CREATE TABLE school.health_camp_participants (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    camp_id        uuid NOT NULL REFERENCES school.health_camps(id) ON DELETE CASCADE,
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    status         text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'screened', 'absent', 'referred')),
    screened_at    timestamptz,
    screened_by    uuid REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (camp_id, student_id_ref)
);
CREATE INDEX school_health_camp_participants_camp_idx ON school.health_camp_participants (tenant_id, camp_id);

-- Assessment types
CREATE TABLE school.health_assessment_types (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    name           text NOT NULL,
    code           text NOT NULL,
    description    text,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX school_health_assessment_types_tenant_idx ON school.health_assessment_types (tenant_id);

-- Assessment templates
CREATE TABLE school.health_assessment_templates (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    assessment_type_id uuid NOT NULL REFERENCES school.health_assessment_types(id),
    name           text NOT NULL,
    version        integer NOT NULL DEFAULT 1,
    is_active      boolean NOT NULL DEFAULT true,
    fields_schema  jsonb NOT NULL DEFAULT '{}'::jsonb,  -- JSON Schema for dynamic form
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_health_assessment_templates_type_idx ON school.health_assessment_templates (tenant_id, assessment_type_id);

-- Assessment template versions (immutable snapshots)
CREATE TABLE school.health_assessment_template_versions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    template_id    uuid NOT NULL REFERENCES school.health_assessment_templates(id) ON DELETE CASCADE,
    version        integer NOT NULL,
    fields_schema  jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (template_id, version)
);
CREATE INDEX school_health_assessment_template_versions_template_idx ON school.health_assessment_template_versions (tenant_id, template_id);

-- Health assessments (per student)
CREATE TABLE school.health_assessments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    template_id    uuid NOT NULL REFERENCES school.health_assessment_templates(id),
    template_version integer NOT NULL,
    assessment_date date NOT NULL DEFAULT current_date,
    assessor_id    uuid NOT NULL REFERENCES auth.users(id),
    assessor_name  text NOT NULL,
    status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'published', 'amended')),
    results        jsonb NOT NULL DEFAULT '{}'::jsonb,  -- field values per template schema
    observations   text,
    referral       text,
    follow_up_required boolean NOT NULL DEFAULT false,
    follow_up_date date,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    published_at   timestamptz
);
CREATE INDEX school_health_assessments_student_idx ON school.health_assessments (tenant_id, student_id_ref);
CREATE INDEX school_health_assessments_tenant_status_idx ON school.health_assessments (tenant_id, status);

-- Assessment results (normalized, query-friendly)
CREATE TABLE school.health_assessment_results (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    assessment_id  uuid NOT NULL REFERENCES school.health_assessments(id) ON DELETE CASCADE,
    field_key      text NOT NULL,
    field_label    text,
    value_text     text,
    value_numeric  numeric,
    unit           text,
    is_normal      boolean,
    reference_range text,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_health_assessment_results_assessment_idx ON school.health_assessment_results (tenant_id, assessment_id);

-- Student health records (longitudinal, aggregated view)
CREATE TABLE school.student_health_records (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    last_assessment_id uuid REFERENCES school.health_assessments(id),
    last_assessment_date date,
    overall_status text CHECK (overall_status IN ('healthy', 'needs_attention', 'under_observation', 'referred')),
    height_cm      numeric(5,2),
    weight_kg      numeric(5,2),
    bmi            numeric(5,2),
    vision_status  text,
    dental_status  text,
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, student_id_ref)
);
CREATE INDEX school_student_health_records_student_idx ON school.student_health_records (tenant_id, student_id_ref);

-- OP (Outpatient) cases
CREATE TABLE school.op_cases (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    case_number    text NOT NULL,
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    institution_id uuid REFERENCES school.institutions(id),
    visit_date     date NOT NULL DEFAULT current_date,
    visit_time     time,
    status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_treatment', 'referred', 'closed', 'cancelled')),
    priority       text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'urgent', 'emergency')),
    complaint_id   uuid REFERENCES school.complaint_categories(id),
    symptoms       text,
    observations   text,
    diagnosis      text,
    treatment      text,
    medication_issued boolean NOT NULL DEFAULT false,
    referred_to    text,
    follow_up_date date,
    closed_at      timestamptz,
    closed_by      uuid REFERENCES auth.users(id),
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_op_cases_student_idx ON school.op_cases (tenant_id, student_id_ref);
CREATE INDEX school_op_cases_tenant_status_idx ON school.op_cases (tenant_id, status);
CREATE INDEX school_op_cases_tenant_visit_idx ON school.op_cases (tenant_id, visit_date);

-- OP case complaints (line items)
CREATE TABLE school.op_case_complaints (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    op_case_id     uuid NOT NULL REFERENCES school.op_cases(id) ON DELETE CASCADE,
    complaint_category_id uuid REFERENCES school.complaint_categories(id),
    description    text NOT NULL,
    severity       text NOT NULL DEFAULT 'mild' CHECK (severity IN ('mild', 'moderate', 'severe')),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_op_case_complaints_case_idx ON school.op_case_complaints (tenant_id, op_case_id);

-- OP case treatments
CREATE TABLE school.op_case_treatments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    op_case_id     uuid NOT NULL REFERENCES school.op_cases(id) ON DELETE CASCADE,
    medicine_id    uuid REFERENCES school.medicines(id),
    medicine_batch_id uuid REFERENCES school.medicine_batches(id),
    dosage         text,
    quantity_issued integer NOT NULL DEFAULT 0,
    instructions   text,
    administered_by uuid REFERENCES auth.users(id),
    administered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_op_case_treatments_case_idx ON school.op_case_treatments (tenant_id, op_case_id);

-- Complaint master (configurable categories)
CREATE TABLE school.complaint_categories (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    name           text NOT NULL,
    code           text NOT NULL,
    description    text,
    is_active      boolean NOT NULL DEFAULT true,
    sort_order     integer NOT NULL DEFAULT 0,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX school_complaint_categories_tenant_idx ON school.complaint_categories (tenant_id);

-- Health follow-ups
CREATE TABLE school.health_followups (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    op_case_id     uuid REFERENCES school.op_cases(id),
    assessment_id  uuid REFERENCES school.health_assessments(id),
    follow_up_date date NOT NULL,
    status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'overdue', 'cancelled')),
    notes          text,
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    completed_at   timestamptz
);
CREATE INDEX school_health_followups_student_idx ON school.health_followups (tenant_id, student_id_ref);
CREATE INDEX school_health_followups_tenant_date_idx ON school.health_followups (tenant_id, follow_up_date);
```

### PHARMACY — `0062_school_pharmacy.sql`

```sql
-- Medicine categories
CREATE TABLE school.medicine_categories (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    name           text NOT NULL,
    code           text NOT NULL,
    description    text,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX school_medicine_categories_tenant_idx ON school.medicine_categories (tenant_id);

-- Medicine catalogue
CREATE TABLE school.medicines (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    category_id    uuid REFERENCES school.medicine_categories(id),
    name           text NOT NULL,
    generic_name   text,
    brand_name     text,
    strength       text,
    dosage_form    text,  -- tablet, syrup, etc.
    manufacturer   text,
    supplier       text,
    min_stock_threshold integer NOT NULL DEFAULT 0,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_medicines_tenant_idx ON school.medicines (tenant_id);
CREATE INDEX school_medicines_tenant_category_idx ON school.medicines (tenant_id, category_id);

-- Medicine batches (lot tracking)
CREATE TABLE school.medicine_batches (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id) ON DELETE CASCADE,
    batch_number   text NOT NULL,
    manufacturer   text,
    supplier       text,
    purchase_price numeric(12,4) NOT NULL DEFAULT 0,
    quantity       integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    received_date  date NOT NULL DEFAULT current_date,
    expiry_date    date NOT NULL,
    location_id    uuid REFERENCES school.inventory_locations(id),
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, medicine_id, batch_number)
);
CREATE INDEX school_medicine_batches_tenant_idx ON school.medicine_batches (tenant_id);
CREATE INDEX school_medicine_batches_medicine_idx ON school.medicine_batches (tenant_id, medicine_id);
CREATE INDEX school_medicine_batches_expiry_idx ON school.medicine_batches (tenant_id, expiry_date);

-- Inventory locations
CREATE TABLE school.inventory_locations (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid REFERENCES school.institutions(id),
    name           text NOT NULL,
    code           text NOT NULL,
    description    text,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX school_inventory_locations_tenant_idx ON school.inventory_locations (tenant_id);

-- Stock balances (current, per medicine per location)
CREATE TABLE school.stock_balances (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    quantity       integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    reserved       integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (medicine_id, location_id)
);
CREATE INDEX school_stock_balances_tenant_idx ON school.stock_balances (tenant_id);

-- Stock transactions (movement ledger)
CREATE TABLE school.stock_transactions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    batch_id       uuid REFERENCES school.medicine_batches(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    transaction_type text NOT NULL CHECK (transaction_type IN ('receipt', 'issue', 'adjustment', 'expired', 'damaged')),
    quantity       integer NOT NULL,  -- positive for receipt/adjustment-in, negative for issue/adjustment-out
    balance_after  integer NOT NULL,
    reference_type text,  -- 'receipt', 'issue', 'adjustment', 'op_case'
    reference_id   uuid,
    performed_by   uuid NOT NULL REFERENCES auth.users(id),
    performed_at   timestamptz NOT NULL DEFAULT now(),
    notes          text
);
CREATE INDEX school_stock_transactions_tenant_idx ON school.stock_transactions (tenant_id);
CREATE INDEX school_stock_transactions_medicine_idx ON school.stock_transactions (tenant_id, medicine_id, performed_at);

-- Stock receipts
CREATE TABLE school.stock_receipts (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    batch_id       uuid REFERENCES school.medicine_batches(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    quantity       integer NOT NULL CHECK (quantity > 0),
    unit_price     numeric(12,4) NOT NULL DEFAULT 0,
    received_by    uuid NOT NULL REFERENCES auth.users(id),
    received_at    timestamptz NOT NULL DEFAULT now(),
    invoice_ref    text,
    notes          text,
    idempotency_key text
);
CREATE INDEX school_stock_receipts_tenant_idx ON school.stock_receipts (tenant_id);
CREATE UNIQUE INDEX school_stock_receipts_idempotency_idx ON school.stock_receipts (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Stock issues
CREATE TABLE school.stock_issues (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    batch_id       uuid REFERENCES school.medicine_batches(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    quantity       integer NOT NULL CHECK (quantity > 0),
    issued_to_student_id uuid REFERENCES school.students(id),
    issued_by      uuid NOT NULL REFERENCES auth.users(id),
    issued_at      timestamptz NOT NULL DEFAULT now(),
    op_case_id     uuid REFERENCES school.op_cases(id),
    notes          text,
    idempotency_key text
);
CREATE INDEX school_stock_issues_tenant_idx ON school.stock_issues (tenant_id);
CREATE UNIQUE INDEX school_stock_issues_idempotency_idx ON school.stock_issues (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Stock adjustments
CREATE TABLE school.stock_adjustments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    batch_id       uuid REFERENCES school.medicine_batches(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    quantity_delta integer NOT NULL,  -- positive or negative
    reason         text NOT NULL,
    adjusted_by    uuid NOT NULL REFERENCES auth.users(id),
    adjusted_at    timestamptz NOT NULL DEFAULT now(),
    notes          text,
    idempotency_key text
);
CREATE INDEX school_stock_adjustments_tenant_idx ON school.stock_adjustments (tenant_id);
CREATE UNIQUE INDEX school_stock_adjustments_idempotency_idx ON school.stock_adjustments (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Stock alert rules
CREATE TABLE school.stock_alert_rules (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    alert_type     text NOT NULL CHECK (alert_type IN ('low_stock', 'expiry')),
    threshold_value integer NOT NULL,
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_stock_alert_rules_tenant_idx ON school.stock_alert_rules (tenant_id);
```

### PERMISSION SEEDING — `0063_school_permissions.sql`

Add all `school.*` permission codes and role-permission mappings.

### Tenant isolation enforcement
- Every `school.*` table has `tenant_id NOT NULL` referencing `org.tenants(id)`
- All queries filter by `tenant_id` from the JWT claim
- Cross-institution references are validated within the same tenant
- No medical data in `emp.employees` or generic profile tables

### Retention & deletion
- Soft deletion via `archived_at` / `status = 'archived'` where appropriate
- Medical records retained per jurisdictional policy; hard delete only via explicit data-retention job
- No medical record contents logged to application logs
