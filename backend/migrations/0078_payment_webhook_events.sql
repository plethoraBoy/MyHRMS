-- Payment provider webhooks (idempotent event ledger) and the invoice tax
-- breakdown. `amount` stays the invoice total so every existing sum keeps its
-- meaning; `subtotal` + `tax_amount` explain it.

CREATE TABLE IF NOT EXISTS shared.payment_webhook_events (
    provider     text NOT NULL,
    event_id     text NOT NULL,
    event_type   text NOT NULL,
    payload      jsonb NOT NULL DEFAULT '{}',
    processed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, event_id)
);

ALTER TABLE shared.subscription_invoices
    ADD COLUMN IF NOT EXISTS subtotal numeric(12,2),
    ADD COLUMN IF NOT EXISTS tax_percent numeric(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_amount numeric(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_label text NOT NULL DEFAULT '';

-- Invoices created before tax existed had no separate subtotal.
UPDATE shared.subscription_invoices SET subtotal = amount WHERE subtotal IS NULL;

ALTER TABLE shared.subscription_invoices
    DROP CONSTRAINT IF EXISTS subscription_invoices_tax_percent_check;
ALTER TABLE shared.subscription_invoices
    ADD CONSTRAINT subscription_invoices_tax_percent_check
    CHECK (tax_percent >= 0 AND tax_percent <= 50);
