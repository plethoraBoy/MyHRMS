"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiDatabase2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { api, ApiError } from "@workspace/api-client/client";

const EMPTY_FORM = {
  name: "",
  slug: "",
  admin_full_name: "",
  admin_email: "",
  admin_password: "",
};

export function CreateOrganizationForm({
  onCreated,
  onCancel,
  organizationId,
}: {
  onCreated?: () => void;
  onCancel?: () => void;
  organizationId?: string;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () =>
      organizationId
        ? api.provisionPlatformOrganization(organizationId, {
            admin_email: form.admin_email,
            admin_full_name: form.admin_full_name,
            admin_password: form.admin_password,
          })
        : api.createPlatformOrganization(form),
    onSuccess: () => {
      setForm(EMPTY_FORM);
      setError(null);
      toast.success(organizationId ? "Organization provisioning recovered successfully." : "Organization created and database provisioned successfully.");
      queryClient.invalidateQueries({ queryKey: ["platform"] });
      onCreated?.();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : organizationId ? "Unable to recover organization provisioning" : "Unable to create organization"),
  });

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p role="alert" className="text-body-2-regular text-text-error-primary">
          {error}
        </p>
      )}
      <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3">
        <p className="text-caption-1-regular text-text-tertiary">Infrastructure configuration</p>
        <dl className="mt-2 flex flex-col gap-1 text-body-2-regular text-text-primary">
          <div className="flex justify-between gap-4">
            <dt>{organizationId ? "Retry database and administrator provisioning" : "Provision a new dedicated PostgreSQL server"}</dt>
            <dd className="text-state-success-text">Enabled</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Database isolation</dt>
            <dd>Dedicated server</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Provisioning status</dt>
            <dd>{create.isPending ? "Provisioning server, database and schema..." : "Idle"}</dd>
          </div>
        </dl>
      </div>
      {!organizationId && (
        <>
          <Input
            label="Organization name"
            value={form.name}
            onChange={(value) => setForm((state) => ({ ...state, name: value }))}
            placeholder="Dorcas Technologies"
          />
          <Input
            label="Slug"
            value={form.slug}
            onChange={(value) => setForm((state) => ({ ...state, slug: value }))}
            hint="Lowercase letters, digits and hyphens. Used to derive the database name."
            placeholder="dorcas"
          />
        </>
      )}
      <Input
        label="Administrator name"
        value={form.admin_full_name}
        onChange={(value) => setForm((state) => ({ ...state, admin_full_name: value }))}
      />
      <Input
        label="Administrator email"
        type="email"
        value={form.admin_email}
        onChange={(value) => setForm((state) => ({ ...state, admin_email: value }))}
        placeholder="admin@dorcas.com"
      />
      <Input
        label="Administrator password"
        type="password"
        value={form.admin_password}
        onChange={(value) => setForm((state) => ({ ...state, admin_password: value }))}
        hint="At least 12 characters."
      />
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="secondary" size="small" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          variant="primary"
          size="small"
          leadingIcon={RiDatabase2Line}
          disabled={
            create.isPending ||
            (!organizationId && (!form.name.trim() || !form.slug.trim())) ||
            !form.admin_full_name.trim() ||
            !form.admin_email.trim() ||
            form.admin_password.length < 12
          }
          onClick={() => create.mutate()}
        >
          {create.isPending ? "Provisioning..." : organizationId ? "Retry provisioning" : "Create and provision"}
        </Button>
      </div>
    </div>
  );
}
