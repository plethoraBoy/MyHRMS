-- School Student: students, identifiers, guardians, enrollments, documents, import

-- ---------------------------------------------------------------- students
CREATE TABLE school.students (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES org.tenants(id),
    student_id         text NOT NULL,  -- human-readable admission number
    first_name         text NOT NULL,
    middle_name        text,
    last_name          text NOT NULL,
    date_of_birth      date,
    gender             text CHECK (gender IN ('male', 'female', 'other', 'prefer_not_to_say')),
    admission_date     date NOT NULL DEFAULT current_date,
    status             text NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active', 'archived', 'graduated', 'withdrawn')),
    institution_id     uuid REFERENCES school.institutions(id),
    class_id           uuid REFERENCES school.classes(id),
    section_id         uuid REFERENCES school.sections(id),
    academic_year_id   uuid REFERENCES school.academic_years(id),
    guardian_primary_name   text,
    guardian_primary_phone  text,
    guardian_primary_email  text,
    medical_alerts     text,  -- non-clinical summary only; full records in health schema
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    archived_at        timestamptz,
    UNIQUE (tenant_id, student_id)
);
CREATE INDEX school_students_tenant_idx ON school.students (tenant_id);
CREATE INDEX school_students_tenant_status_idx ON school.students (tenant_id, status);
CREATE INDEX school_students_inst_class_idx ON school.students (tenant_id, institution_id, class_id, section_id);

-- ---------------------------------------------------------- student identifiers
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

-- ------------------------------------------------------------------ guardians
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

-- ----------------------------------------------------------------- enrollments
CREATE TABLE school.student_enrollments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id) ON DELETE CASCADE,
    academic_year_id uuid NOT NULL REFERENCES school.academic_years(id),
    class_id       uuid REFERENCES school.classes(id),
    section_id     uuid REFERENCES school.sections(id),
    enrolled_from  date NOT NULL,
    enrolled_to    date,
    status         text NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'completed', 'withdrawn')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (enrolled_to IS NULL OR enrolled_to >= enrolled_from)
);
CREATE INDEX school_student_enrollments_student_idx ON school.student_enrollments (tenant_id, student_id_ref);
CREATE INDEX school_student_enrollments_year_idx ON school.student_enrollments (tenant_id, academic_year_id);

-- ------------------------------------------------------------- student documents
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

-- ----------------------------------------------------------- student import jobs
CREATE TABLE school.student_import_jobs (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    file_name      text NOT NULL,
    status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'validating', 'completed', 'failed', 'partially_completed')),
    total_rows     integer NOT NULL DEFAULT 0,
    valid_rows     integer NOT NULL DEFAULT 0,
    error_rows     integer NOT NULL DEFAULT 0,
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    completed_at   timestamptz
);
CREATE INDEX school_student_import_jobs_tenant_idx ON school.student_import_jobs (tenant_id);
CREATE INDEX school_student_import_jobs_status_idx ON school.student_import_jobs (tenant_id, status);

-- ------------------------------------------------------------ student import rows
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
CREATE INDEX school_student_import_rows_valid_idx ON school.student_import_rows (tenant_id, is_valid);
