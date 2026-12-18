-- School pharmacy: database-level stock consistency.
--
-- Three stores describe the same stock:
--   * school.medicine_batches.quantity         - physical stock per batch
--   * school.stock_balances.quantity           - running stock per (medicine, location)
--   * school.stock_transactions.balance_after  - what the ledger claims after each move
--
-- ENFORCED BY THE DATABASE (this migration):
--   1. No stock quantity is negative. medicine_batches already has
--      CHECK (quantity >= 0); stock_balances gets the same check here if a
--      database predates it. The ledger rejects a negative balance_after.
--   2. Batch-attributed balance movement. Whenever a batch quantity changes
--      (insert, update, delete, or a move to another location), the balance
--      for that (tenant_id, medicine_id, location_id) moves by the same
--      delta. A batch write can therefore never leave the balance behind,
--      and a balance write can never go negative.
--   3. Ledger guard. A stock_transactions row must agree with the state it
--      claims: balance_after equals stock_balances.quantity when the balance
--      row exists, and a row naming a batch must name a batch of the same
--      tenant and medicine at the same location.
--
-- REPORTED, NOT ENFORCED (GET /api/v1/pharmacy/stock/reconciliation):
--   stock_balances.quantity = sum(active medicine_batches.quantity).
--   An adjustment without a batch legitimately moves only the balance (and
--   the ledger), so this equality is a data-quality signal, not an
--   invariant; the trigger never forces it globally. Deactivating a batch
--   (is_active = false) is likewise reported by reconciliation, not enforced.
--   Pre-existing drift is left untouched for reconciliation to surface.

-- ---------------------------------------------------------------- helpers

-- Move one (tenant, medicine, location) balance by p_delta, creating the row
-- when it does not exist. Never lets the result go negative.
CREATE OR REPLACE FUNCTION school.apply_stock_delta(
    p_tenant uuid,
    p_medicine uuid,
    p_location uuid,
    p_delta integer
) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    v_quantity integer;
BEGIN
    LOOP
        SELECT quantity INTO v_quantity
        FROM school.stock_balances
        WHERE tenant_id = p_tenant
          AND medicine_id = p_medicine
          AND location_id IS NOT DISTINCT FROM p_location
        FOR UPDATE;

        IF FOUND THEN
            IF v_quantity + p_delta < 0 THEN
                RAISE EXCEPTION
                    'stock change of % would make the balance negative for medicine % at location %',
                    p_delta, p_medicine, COALESCE(p_location::text, 'unassigned')
                    USING ERRCODE = 'check_violation';
            END IF;
            UPDATE school.stock_balances
               SET quantity = v_quantity + p_delta, updated_at = now()
             WHERE tenant_id = p_tenant
               AND medicine_id = p_medicine
               AND location_id IS NOT DISTINCT FROM p_location;
            RETURN v_quantity + p_delta;
        END IF;

        IF p_delta < 0 THEN
            RAISE EXCEPTION
                'stock change of % would make the balance negative for medicine % at location %',
                p_delta, p_medicine, COALESCE(p_location::text, 'unassigned')
                USING ERRCODE = 'check_violation';
        END IF;

        BEGIN
            INSERT INTO school.stock_balances
                (tenant_id, medicine_id, location_id, quantity, reserved, updated_at)
            VALUES (p_tenant, p_medicine, p_location, p_delta, 0, now())
            RETURNING quantity INTO v_quantity;
            RETURN v_quantity;
        EXCEPTION WHEN unique_violation THEN
            -- A concurrent writer created the row; loop and update it.
        END;
    END LOOP;
END $$;

-- ---------------------------------------------------------------- trigger

-- One function, three triggers:
--   medicine_batches   -> keep the balance in step with batch quantity
--   stock_transactions -> ledger guard (balance_after / batch attribution)
--   stock_balances     -> non-negative guard with a readable message
CREATE OR REPLACE FUNCTION school.enforce_stock_consistency() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_tenant uuid;
    v_medicine uuid;
    v_location uuid;
    v_delta integer;
    v_balance integer;
    v_batch_tenant uuid;
    v_batch_medicine uuid;
    v_batch_location uuid;
BEGIN
    IF TG_TABLE_NAME = 'medicine_batches' THEN
        IF TG_OP = 'INSERT' THEN
            v_tenant := NEW.tenant_id;
            v_medicine := NEW.medicine_id;
            v_location := NEW.location_id;
            v_delta := NEW.quantity;
        ELSIF TG_OP = 'UPDATE' THEN
            IF NEW.tenant_id IS NOT DISTINCT FROM OLD.tenant_id
               AND NEW.medicine_id IS NOT DISTINCT FROM OLD.medicine_id
               AND NEW.location_id IS NOT DISTINCT FROM OLD.location_id THEN
                v_tenant := NEW.tenant_id;
                v_medicine := NEW.medicine_id;
                v_location := NEW.location_id;
                v_delta := NEW.quantity - OLD.quantity;
            ELSE
                -- The batch moved: take the old quantity out of the old
                -- balance and put the new quantity into the new one.
                IF OLD.quantity <> 0 THEN
                    PERFORM school.apply_stock_delta(
                        OLD.tenant_id, OLD.medicine_id, OLD.location_id, -OLD.quantity);
                END IF;
                v_tenant := NEW.tenant_id;
                v_medicine := NEW.medicine_id;
                v_location := NEW.location_id;
                v_delta := NEW.quantity;
            END IF;
        ELSE
            v_tenant := OLD.tenant_id;
            v_medicine := OLD.medicine_id;
            v_location := OLD.location_id;
            v_delta := -OLD.quantity;
        END IF;

        IF v_delta <> 0 THEN
            PERFORM school.apply_stock_delta(v_tenant, v_medicine, v_location, v_delta);
        END IF;

    ELSIF TG_TABLE_NAME = 'stock_transactions' THEN
        IF NEW.balance_after < 0 THEN
            RAISE EXCEPTION
                'stock ledger balance_after must not be negative (got %)',
                NEW.balance_after
                USING ERRCODE = 'check_violation';
        END IF;

        SELECT quantity INTO v_balance
        FROM school.stock_balances
        WHERE tenant_id = NEW.tenant_id
          AND medicine_id = NEW.medicine_id
          AND location_id IS NOT DISTINCT FROM NEW.location_id;

        IF FOUND AND NEW.balance_after <> v_balance THEN
            RAISE EXCEPTION
                'stock ledger entry claims balance_after %, but the stock balance is % for medicine % at location %',
                NEW.balance_after, v_balance, NEW.medicine_id,
                COALESCE(NEW.location_id::text, 'unassigned')
                USING ERRCODE = 'check_violation';
        END IF;

        IF NEW.batch_id IS NOT NULL THEN
            SELECT tenant_id, medicine_id, location_id
              INTO v_batch_tenant, v_batch_medicine, v_batch_location
            FROM school.medicine_batches
            WHERE id = NEW.batch_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'stock ledger entry references batch %, which does not exist',
                    NEW.batch_id
                    USING ERRCODE = 'foreign_key_violation';
            END IF;
            IF v_batch_tenant <> NEW.tenant_id OR v_batch_medicine <> NEW.medicine_id THEN
                RAISE EXCEPTION
                    'stock ledger entry names batch %, which belongs to another tenant or medicine',
                    NEW.batch_id
                    USING ERRCODE = 'check_violation';
            END IF;
            IF v_batch_location IS DISTINCT FROM NEW.location_id THEN
                RAISE EXCEPTION
                    'stock ledger entry names batch % stored at location %, but the entry is for location %',
                    NEW.batch_id, COALESCE(v_batch_location::text, 'unassigned'),
                    COALESCE(NEW.location_id::text, 'unassigned')
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;

    ELSIF TG_TABLE_NAME = 'stock_balances' THEN
        IF NEW.quantity < 0 OR NEW.reserved < 0 THEN
            RAISE EXCEPTION
                'stock quantities must not be negative (quantity %, reserved %)',
                NEW.quantity, NEW.reserved
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END $$;

-- ------------------------------------------------------------- triggers

DROP TRIGGER IF EXISTS medicine_batches_stock_consistency ON school.medicine_batches;
CREATE TRIGGER medicine_batches_stock_consistency
    AFTER INSERT OR UPDATE OR DELETE ON school.medicine_batches
    FOR EACH ROW EXECUTE FUNCTION school.enforce_stock_consistency();

DROP TRIGGER IF EXISTS stock_balances_stock_consistency ON school.stock_balances;
CREATE TRIGGER stock_balances_stock_consistency
    BEFORE INSERT OR UPDATE ON school.stock_balances
    FOR EACH ROW EXECUTE FUNCTION school.enforce_stock_consistency();

DROP TRIGGER IF EXISTS stock_transactions_stock_consistency ON school.stock_transactions;
CREATE TRIGGER stock_transactions_stock_consistency
    BEFORE INSERT ON school.stock_transactions
    FOR EACH ROW EXECUTE FUNCTION school.enforce_stock_consistency();

-- ------------------------------------------------------- non-negative check
-- 0062 already declares CHECK (quantity >= 0) inline; this only adds the
-- constraint on databases that predate it. A dirty database is left alone
-- with a NOTICE so startup does not fail (the trigger reports violations).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'school.stock_balances'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%quantity >= 0%'
    ) THEN
        IF EXISTS (SELECT 1 FROM school.stock_balances WHERE quantity < 0) THEN
            RAISE NOTICE 'skipping stock_balances_quantity_nonnegative: negative quantities exist';
        ELSE
            ALTER TABLE school.stock_balances
                ADD CONSTRAINT stock_balances_quantity_nonnegative CHECK (quantity >= 0);
        END IF;
    END IF;
END $$;
