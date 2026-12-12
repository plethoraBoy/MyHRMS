"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiDatabase2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { api, ApiError } from "@workspace/api-client/client";

const EMPTY_FORM = {
  name: "",
  slug: "",
  plan: "standard",
  admin_full_name: "",
  admin_email: "",
  admin_password: "",
};

/** "ABC Company" → "abc-company": the value the sign-in Workspace field expects. */
function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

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
  // The slug follows the name until the operator edits it by hand.
  const [slugEdited, setSlugEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plans = useQuery({
    queryKey: ["platform", "plans"],
    queryFn: () => api.studioPlans(),
    enabled: !organizationId,
  });
  const planRows = ((plans.data?.data ?? []) as Array<Record<string, unknown>>).filter(
    (plan) => plan.status !== "archived",
  );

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
      setSlugEdited(false);
      setError(null);
      toast.success(organizationId ? "Organization provisioning recovered successfully." : "Organization created and database provisioned successfully.");
      queryClient.invalidateQueries({ queryKey: ["platform"] });
      onCreated?.();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : organizationId ? "Unable to recover organization provisioning" : "Unable to create organization"),
  });

  const slug = form.slug.trim();
  const email = form.admin_email.trim();

  return (
    <div className="flex flex-col gap-5">
      {error && (
        <p role="alert" className="text-body-2-regular text-text-error-primary">
          {error}
        </p>
      )}

      {!organizationId && (
        <>
          <Input
            label="Organization name"
            value={form.name}
            onChange={(value) =>
              setForm((state) => ({
                ...state,
                name: value,
                slug: slugEdited ? state.slug : slugify(value),
              }))
            }
            placeholder="e.g. ABC Company"
          />
          <Input
            label="Workspace slug"
            value={form.slug}
            onChange={(value) => {
              setSlugEdited(true);
              setForm((state) => ({ ...state, slug: value }));
            }}
            hint="This is the Workspace you type on the sign-in page. Lowercase letters, digits and hyphens."
            placeholder="e.g. abc-company"
          />
          <Select
            label="Subscription plan"
            selectedKey={form.plan}
            onSelectionChange={(key) => key && setForm((state) => ({ ...state, plan: String(key) }))}
          >
            {planRows.length === 0 ? (
              <SelectItem id="standard">Standard</SelectItem>
            ) : (
              planRows.map((plan) => (
                <SelectItem key={String(plan.code)} id={String(plan.code)}>
                  {String(plan.name ?? plan.code)}
                </SelectItem>
              ))
            )}
          </Select>
          {slug && (
            <p className="text-caption-1-regular text-text-tertiary">
              After creation, sign in with workspace <span className="text-text-primary">{slug}</span>
              {email ? (
                <>
                  {" "}as <span className="text-text-primary">{email}</span>
                </>
              ) : null}
              .
            </p>
          )}
          <div aria-hidden className="border-t border-separator-border" />
        </>
      )}

      <Input
        label="Administrator name"
        value={form.admin_full_name}
        onChange={(value) => setForm((state) => ({ ...state, admin_full_name: value }))}
        placeholder="e.g. Dorcas Admin"
      />
      <Input
        label="Administrator email"
        type="email"
        value={form.admin_email}
        onChange={(value) => setForm((state) => ({ ...state, admin_email: value }))}
        hint="Used to sign in to this workspace."
        placeholder={`admin@${slug || "abc-company"}.com`}
      />
      <Input
        label="Administrator password"
        type="password"
        value={form.admin_password}
        onChange={(value) => setForm((state) => ({ ...state, admin_password: value }))}
        hint="At least 12 characters."
      />

      {organizationId && create.isPending && (
        <p className="text-caption-1-regular text-text-tertiary">
          Provisioning server, database and schema…
        </p>
      )}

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
            (!organizationId && (!form.name.trim() || !slug)) ||
            !form.admin_full_name.trim() ||
            !email.includes("@") ||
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
