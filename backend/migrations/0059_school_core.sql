-- School Core: institutions, academic years, terms, classes, sections
-- Tenant-scoped; one tenant may own multiple institutions.
-- Distinct from HRMS org.companies / org.departments.

CREATE SCHEMA IF NOT EXISTS school;

-- ---------------------------------------------------------------- institutions
CREATE TABLE school.institutions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    uuid NOT NULL REFERENCES org.tenants(id),
    name         text NOT NULL,
    code         text NOT NULL,
    status       text NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active', 'suspended', 'archived')),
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

-- Institution addresses (normalized, supports multiple addresses)
CREATE TABLE school.institution_addresses (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id) ON DELETE CASCADE,
    type           text NOT NULL DEFAULT 'primary'
                   CHECK (type IN ('primary', 'mailing', 'billing', 'campus')),
    address_line   text NOT NULL,
    city           text NOT NULL,
    state          text,
    postal_code    text,
    country_code   char(2),
    is_primary     boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_institution_addresses_inst_idx ON school.institution_addresses (tenant_id, institution_id);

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
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_institution_contacts_inst_idx ON school.institution_contacts (tenant_id, institution_id);

-- Institution settings (key-value configuration)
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

-- ------------------------------------------------------------- academic years
CREATE TABLE school.academic_years (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    institution_id uuid NOT NULL REFERENCES school.institutions(id) ON DELETE CASCADE,
    name           text NOT NULL,
    code           text NOT NULL,
    start_date     date NOT NULL,
    end_date       date NOT NULL,
    is_active      boolean NOT NULL DEFAULT false,
    status         text NOT NULL DEFAULT 'planned'
                   CHECK (status IN ('planned', 'active', 'completed', 'archived')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, institution_id, code),
    CHECK (end_date >= start_date)
);
CREATE INDEX school_academic_years_tenant_idx ON school.academic_years (tenant_id);
CREATE INDEX school_academic_years_inst_active_idx ON school.academic_years (tenant_id, institution_id, is_active);

-- ------------------------------------------------------------- academic terms
CREATE TABLE school.academic_terms (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       uuid NOT NULL REFERENCES org.tenants(id),
    academic_year_id uuid NOT NULL REFERENCES school.academic_years(id) ON DELETE CASCADE,
    name            text NOT NULL,
    code            text NOT NULL,
    start_date      date NOT NULL,
    end_date        date NOT NULL,
    is_active       boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (academic_year_id, code),
    CHECK (end_date >= start_date)
);
CREATE INDEX school_academic_terms_year_idx ON school.academic_terms (tenant_id, academic_year_id);

-- ------------------------------------------------------------------- classes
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

-- ------------------------------------------------------------------ sections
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
