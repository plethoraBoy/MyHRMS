-- School Pharmacy: medicines, batches, stock, alerts

-- ------------------------------------------------------- medicine categories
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

-- ------------------------------------------------------------------- medicines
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

-- ------------------------------------------------------- inventory locations
-- (defined before medicine_batches, which references it)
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

-- --------------------------------------------------------- medicine batches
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

-- OP-case treatment medicine FKs (tables now exist)
ALTER TABLE school.op_case_treatments
    ADD CONSTRAINT op_case_treatments_medicine_id_fkey
    FOREIGN KEY (medicine_id) REFERENCES school.medicines(id),
    ADD CONSTRAINT op_case_treatments_medicine_batch_id_fkey
    FOREIGN KEY (medicine_batch_id) REFERENCES school.medicine_batches(id);

-- ------------------------------------------------------- stock balances
CREATE TABLE school.stock_balances (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    quantity       integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    reserved       integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
-- A NULL location_id means "unassigned stock"; a plain UNIQUE would treat
-- NULLs as distinct and allow duplicate balance rows. Coalesce to a zero
-- UUID so (tenant, medicine, location) is genuinely unique.
CREATE UNIQUE INDEX school_stock_balances_uq
    ON school.stock_balances (tenant_id, medicine_id, (COALESCE(location_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX school_stock_balances_tenant_idx ON school.stock_balances (tenant_id);

-- ---------------------------------------------------- stock transactions
CREATE TABLE school.stock_transactions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      uuid NOT NULL REFERENCES org.tenants(id),
    medicine_id    uuid NOT NULL REFERENCES school.medicines(id),
    batch_id       uuid REFERENCES school.medicine_batches(id),
    location_id    uuid REFERENCES school.inventory_locations(id),
    transaction_type text NOT NULL
                     CHECK (transaction_type IN ('receipt', 'issue', 'adjustment', 'expired', 'damaged')),
    quantity       integer NOT NULL,  -- positive for receipt/adjustment-in, negative for issue/out
    balance_after  integer NOT NULL,
    reference_type text,  -- 'receipt', 'issue', 'adjustment', 'op_case'
    reference_id   uuid,
    performed_by   uuid NOT NULL REFERENCES auth.users(id),
    performed_at   timestamptz NOT NULL DEFAULT now(),
    notes          text
);
CREATE INDEX school_stock_transactions_tenant_idx ON school.stock_transactions (tenant_id);
CREATE INDEX school_stock_transactions_medicine_idx ON school.stock_transactions (tenant_id, medicine_id, performed_at);

-- ------------------------------------------------------- stock receipts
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
CREATE UNIQUE INDEX school_stock_receipts_idempotency_idx
    ON school.stock_receipts (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- --------------------------------------------------------- stock issues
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
CREATE UNIQUE INDEX school_stock_issues_idempotency_idx
    ON school.stock_issues (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------- stock adjustments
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
CREATE UNIQUE INDEX school_stock_adjustments_idempotency_idx
    ON school.stock_adjustments (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ------------------------------------------------------- stock alert rules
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
