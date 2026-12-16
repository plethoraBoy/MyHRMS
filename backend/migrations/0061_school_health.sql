-- School Health: camps, assessments, OP cases, complaints, followups

-- ----------------------------------------------------------------- health camps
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
    status         text NOT NULL DEFAULT 'scheduled'
                   CHECK (status IN ('scheduled', 'in_progress', 'completed', 'cancelled')),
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
CREATE INDEX school_health_camps_status_idx ON school.health_camps (tenant_id, status);

-- ------------------------------------------------------- camp participants
CREATE TABLE school.health_camp_participants (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    camp_id        uuid NOT NULL REFERENCES school.health_camps(id) ON DELETE CASCADE,
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    status         text NOT NULL DEFAULT 'registered'
                   CHECK (status IN ('registered', 'screened', 'absent', 'referred')),
    screened_at    timestamptz,
    screened_by    uuid REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (camp_id, student_id_ref)
);
CREATE INDEX school_health_camp_participants_camp_idx ON school.health_camp_participants (tenant_id, camp_id);
CREATE INDEX school_health_camp_participants_student_idx ON school.health_camp_participants (tenant_id, student_id_ref);

-- ------------------------------------------------------- assessment types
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

-- ------------------------------------------------------ assessment templates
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

-- -------------------------------------------- assessment template versions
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

-- ------------------------------------------------------------------- assessments
CREATE TABLE school.health_assessments (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref     uuid NOT NULL REFERENCES school.students(id),
    template_id        uuid NOT NULL REFERENCES school.health_assessment_templates(id),
    template_version   integer NOT NULL,
    assessment_date    date NOT NULL DEFAULT current_date,
    assessor_id        uuid NOT NULL REFERENCES auth.users(id),
    assessor_name      text NOT NULL,
    status             text NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft', 'submitted', 'published', 'amended')),
    results            jsonb NOT NULL DEFAULT '{}'::jsonb,  -- field values per template schema
    observations       text,
    referral           text,
    follow_up_required boolean NOT NULL DEFAULT false,
    follow_up_date     date,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    published_at       timestamptz
);
CREATE INDEX school_health_assessments_student_idx ON school.health_assessments (tenant_id, student_id_ref);
CREATE INDEX school_health_assessments_tenant_status_idx ON school.health_assessments (tenant_id, status);
CREATE INDEX school_health_assessments_tenant_date_idx ON school.health_assessments (tenant_id, assessment_date);

-- ------------------------------------------------------- assessment results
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

-- ------------------------------------------------------- student health records
CREATE TABLE school.student_health_records (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref     uuid NOT NULL REFERENCES school.students(id),
    last_assessment_id uuid REFERENCES school.health_assessments(id),
    last_assessment_date date,
    overall_status     text CHECK (overall_status IN ('healthy', 'needs_attention', 'under_observation', 'referred')),
    height_cm          numeric(5,2),
    weight_kg          numeric(5,2),
    bmi                numeric(5,2),
    vision_status      text,
    dental_status      text,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, student_id_ref)
);
CREATE INDEX school_student_health_records_student_idx ON school.student_health_records (tenant_id, student_id_ref);

-- -------------------------------------------------------------------- op cases
CREATE TABLE school.op_cases (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    case_number    text NOT NULL,
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    institution_id uuid REFERENCES school.institutions(id),
    visit_date     date NOT NULL DEFAULT current_date,
    visit_time     time,
    status         text NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open', 'in_treatment', 'referred', 'closed', 'cancelled')),
    priority       text NOT NULL DEFAULT 'normal'
                   CHECK (priority IN ('low', 'normal', 'urgent', 'emergency')),
    complaint_id   uuid,  -- FK added below once complaint_categories exists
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
CREATE INDEX school_op_cases_case_number_idx ON school.op_cases (tenant_id, case_number);

-- ------------------------------------------------------- op case treatments
-- (created here without medicine FKs; FKs added in 0062 once pharmacy tables exist)
CREATE TABLE school.op_case_treatments (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    op_case_id     uuid NOT NULL REFERENCES school.op_cases(id) ON DELETE CASCADE,
    medicine_id    uuid,
    medicine_batch_id uuid,
    dosage         text,
    quantity_issued integer NOT NULL DEFAULT 0,
    instructions   text,
    administered_by uuid REFERENCES auth.users(id),
    administered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_op_case_treatments_case_idx ON school.op_case_treatments (tenant_id, op_case_id);

-- ------------------------------------------------------------------- complaints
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

-- ------------------------------------------------------ op case complaints
CREATE TABLE school.op_case_complaints (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    op_case_id     uuid NOT NULL REFERENCES school.op_cases(id) ON DELETE CASCADE,
    complaint_category_id uuid REFERENCES school.complaint_categories(id),
    description    text NOT NULL,
    severity       text NOT NULL DEFAULT 'mild'
                   CHECK (severity IN ('mild', 'moderate', 'severe')),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_op_case_complaints_case_idx ON school.op_case_complaints (tenant_id, op_case_id);

ALTER TABLE school.op_cases
    ADD CONSTRAINT op_cases_complaint_id_fkey
    FOREIGN KEY (complaint_id) REFERENCES school.complaint_categories(id);

-- ------------------------------------------------------------------- followups
CREATE TABLE school.health_followups (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    student_id_ref uuid NOT NULL REFERENCES school.students(id),
    op_case_id     uuid REFERENCES school.op_cases(id),
    assessment_id  uuid REFERENCES school.health_assessments(id),
    follow_up_date date NOT NULL,
    status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'completed', 'overdue', 'cancelled')),
    notes          text,
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    completed_at   timestamptz
);
CREATE INDEX school_health_followups_student_idx ON school.health_followups (tenant_id, student_id_ref);
CREATE INDEX school_health_followups_tenant_date_idx ON school.health_followups (tenant_id, follow_up_date);

-- --------------------------------------------------------------- default seed
-- Default assessment types + one template each, per tenant known to this
-- database. Tenants can edit/deactivate these; new types are tenant-owned.
INSERT INTO school.health_assessment_types (tenant_id, name, code, description)
SELECT t.id, v.name, v.code, v.description
FROM org.tenants t
CROSS JOIN (VALUES
    ('General Health', 'general', 'Height, weight, BMI and general observations'),
    ('Vision Screening', 'vision', 'Visual acuity and follow-up'),
    ('Dental Screening', 'dental', 'Oral health screening'),
    ('Physical Health', 'physical', 'Physical fitness and posture'),
    ('Emotional Wellness', 'emotional', 'Emotional wellness screening'),
    ('Social Wellness', 'social', 'Social wellness screening')
) AS v(name, code, description)
ON CONFLICT (tenant_id, code) DO NOTHING;

INSERT INTO school.health_assessment_templates (tenant_id, assessment_type_id, name, version, fields_schema)
SELECT ty.tenant_id, ty.id, ty.name || ' Template', 1, f.schema
FROM school.health_assessment_types ty
JOIN LATERAL (VALUES (ty.code)) AS c(code) ON true
JOIN (VALUES
    ('general', '[{"key":"height_cm","label":"Height (cm)","type":"number","required":false},{"key":"weight_kg","label":"Weight (kg)","type":"number","required":false},{"key":"bmi","label":"BMI","type":"number","required":false},{"key":"general_observations","label":"General observations","type":"text","required":false}]'::jsonb),
    ('vision', '[{"key":"right_eye","label":"Right eye","type":"text","required":false},{"key":"left_eye","label":"Left eye","type":"text","required":false},{"key":"vision_status","label":"Vision status","type":"select","options":["normal","needs_attention","referred"],"required":true}]'::jsonb),
    ('dental', '[{"key":"dental_status","label":"Dental status","type":"select","options":["healthy","needs_attention","referred"],"required":true},{"key":"dental_observations","label":"Dental observations","type":"text","required":false}]'::jsonb),
    ('physical', '[{"key":"posture","label":"Posture","type":"text","required":false},{"key":"physical_observations","label":"Physical observations","type":"text","required":false}]'::jsonb),
    ('emotional', '[{"key":"emotional_status","label":"Emotional status","type":"select","options":["stable","needs_attention","referred"],"required":true},{"key":"emotional_observations","label":"Emotional observations","type":"text","required":false}]'::jsonb),
    ('social', '[{"key":"social_status","label":"Social status","type":"select","options":["stable","needs_attention","referred"],"required":true},{"key":"social_observations","label":"Social observations","type":"text","required":false}]'::jsonb)
) AS f(code, schema) ON f.code = ty.code
ON CONFLICT DO NOTHING;

INSERT INTO school.health_assessment_template_versions (tenant_id, template_id, version, fields_schema)
SELECT t.tenant_id, t.id, t.version, t.fields_schema
FROM school.health_assessment_templates t
ON CONFLICT (template_id, version) DO NOTHING;
