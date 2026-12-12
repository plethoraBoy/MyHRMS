-- Approval delegation for leave: a manager (delegator) can temporarily hand
-- approval rights to a delegate for a date window. The leave service checks
-- this table when the caller is not the employee's manager; elevated roles
-- remain the escalation path for long-pending requests.
CREATE TABLE IF NOT EXISTS leave.approval_delegations (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        uuid NOT NULL REFERENCES org.tenants(id) ON DELETE CASCADE,
    delegator_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    delegate_user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    starts_on        date NOT NULL,
    ends_on          date NOT NULL CHECK (ends_on >= starts_on),
    reason           text NOT NULL DEFAULT '',
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK (delegator_user_id <> delegate_user_id)
);
CREATE INDEX IF NOT EXISTS approval_delegations_delegate_idx
    ON leave.approval_delegations (tenant_id, delegator_user_id, starts_on, ends_on);
