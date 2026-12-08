"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiCloseLine, RiKey2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Modal, ModalBody, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { humanize } from "@workspace/shared/format";
import type { AccessUserRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useAccessPermissions, useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";

import { useAuth } from "@/lib/auth-store";

const ROLE_TONE: Record<string, StatusTone> = {
  super_admin: "danger",
  tenant_admin: "warning",
  hr_manager: "info",
  manager: "success",
  employee: "neutral",
  auditor: "neutral",
};

function roleTone(role: string): StatusTone {
  return ROLE_TONE[role] ?? "neutral";
}

export function AccessView() {
  const currentUser = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const users = useAccessUsers();
  const roles = useAccessRoles();
  const permissions = useAccessPermissions();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [permissionToAdd, setPermissionToAdd] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["access", "users"] });
  const fail = (err: unknown) => {
    const message = err instanceof ApiError ? err.message : "Unable to update access";
    setError(message);
    toast(message);
  };

  const roleMutation = useMutation({
    mutationFn: ({ id, role, grant }: { id: string; role: string; grant: boolean }) =>
      grant ? api.grantAccessRole(id, role) : api.revokeAccessRole(id, role),
    onSuccess: (_data, vars) => {
      setError(null);
      toast(vars.grant ? "Role granted" : "Role revoked");
      refresh();
    },
    onError: fail,
  });

  const permissionMutation = useMutation({
    mutationFn: ({ id, code, grant }: { id: string; code: string; grant: boolean }) =>
      grant ? api.grantAccessPermission(id, code) : api.revokeAccessPermission(id, code),
    onSuccess: (_data, vars) => {
      setPermissionToAdd("");
      setError(null);
      toast(vars.grant ? "Permission granted" : "Permission revoked");
      refresh();
    },
    onError: fail,
  });

  const rows = users.data?.data ?? [];
  const selected = rows.find((user) => user.id === selectedId) ?? null;
  const roleList = roles.data?.data ?? [];
  const permissionList = permissions.data?.data ?? [];

  const rolePermissions = new Set(
    roleList.filter((role) => selected?.roles.includes(role.name)).flatMap((role) => role.permissions),
  );
  const addablePermissions = permissionList.filter(
    (permission) => !selected?.extra_permissions.includes(permission.code),
  );

  const toggleRole = (role: string, grant: boolean) => {
    if (!selected) return;
    roleMutation.mutate({ id: selected.id, role, grant });
  };

  const columns: DataTableColumn<AccessUserRow>[] = [
    {
      id: "name",
      header: "User",
      isRowHeader: true,
      cell: (row) => (
        <div className="flex flex-col">
          <span className="text-body-2-medium text-text-primary">{row.full_name}</span>
          <span className="text-caption-1-regular text-text-tertiary">{row.email}</span>
        </div>
      ),
    },
    {
      id: "roles",
      header: "Roles",
      cell: (row) => (
        <div className="flex flex-wrap gap-1">
          {row.roles.length === 0 ? (
            <span className="text-text-tertiary">-</span>
          ) : (
            row.roles.map((role) => (
              <StatusBadge key={role} tone={roleTone(role)}>
                {humanize(role)}
              </StatusBadge>
            ))
          )}
        </div>
      ),
    },
    {
      id: "extra",
      header: "Extra permissions",
      cell: (row) =>
        row.extra_permissions.length === 0 ? (
          <span className="text-text-tertiary">-</span>
        ) : (
          <StatusBadge tone="info">{row.extra_permissions.length} granted</StatusBadge>
        ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            setSelectedId(row.id);
            setPermissionToAdd("");
            setError(null);
          }}
        >
          Manage
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Access"
        description="Roles set the default pages and actions. Extra permissions add one capability on top."
      />

      <SectionCard
        title="How access works"
        description="Page visibility is a convenience. Every API request is checked against the same permission on the server."
      >
        <p className="px-5 py-4 text-body-2-regular text-text-secondary">
          Changes are stored immediately and take effect at the user&apos;s next sign-in, because permissions
          travel inside the session token.
        </p>
      </SectionCard>

      <SectionCard title="Users" description="Manage roles and one-off permission grants per person.">
        {users.isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="h-10 w-full" />
            <Skeleton shape="text" className="h-10 w-full" />
            <Skeleton shape="text" className="h-10 w-full" />
          </div>
        ) : users.isError ? (
          <ErrorState message="Access management requires the auth.access.manage permission." />
        ) : (
          <DataTable<AccessUserRow>
            aria-label="Users and access"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            empty={
              <EmptyState
                icon={RiKey2Line}
                title="No users to manage"
                body="Users appear here once they sign in or are provisioned."
              />
            }
          />
        )}
      </SectionCard>

      <Modal size="lg" isOpen={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <ModalHeader
          title={selected ? selected.full_name : "Manage access"}
          description={selected?.email ?? ""}
        />
        <ModalBody className="flex flex-col gap-6 py-2">
          {error && <p className="text-body-2-regular text-text-error-primary">{error}</p>}

          <section className="flex flex-col gap-2">
            <h2 className="text-title-3-semibold text-text-primary">Roles</h2>
            <p className="text-caption-1-regular text-text-tertiary">
              A user keeps the union of every assigned role&apos;s permissions.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {roleList.map((role) => {
                const checked = selected?.roles.includes(role.name) ?? false;
                const selfLastRole =
                  selected?.id === currentUser?.userId && checked && (selected?.roles.length ?? 0) <= 1;
                return (
                  <div
                    key={role.name}
                    className="flex flex-col gap-1 rounded-xl border border-border-button-default p-3"
                  >
                    <Checkbox
                      isSelected={checked}
                      isDisabled={roleMutation.isPending || selfLastRole}
                      onChange={(next) => toggleRole(role.name, next)}
                    >
                      {humanize(role.name)}
                    </Checkbox>
                    <span className="text-caption-1-regular text-text-tertiary">
                      {role.permissions.length} permissions
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-title-3-semibold text-text-primary">Extra permissions</h2>
            <p className="text-caption-1-regular text-text-tertiary">
              One-off grants for a need the role does not cover. Prefer a role change when several people
              need the same capability.
            </p>
            <div className="flex flex-wrap gap-2">
              {(selected?.extra_permissions ?? []).length === 0 && (
                <span className="text-body-2-regular text-text-tertiary">None granted.</span>
              )}
              {selected?.extra_permissions.map((code) => (
                <span
                  key={code}
                  className="flex items-center gap-1 rounded-lg bg-background-secondary-default py-1 ps-2 pe-1 text-caption-1-medium text-text-secondary"
                >
                  {code}
                  <Button
                    variant="ghost"
                    size="xs"
                    iconOnly
                    aria-label={`Remove ${code}`}
                    leadingIcon={RiCloseLine}
                    disabled={permissionMutation.isPending}
                    onClick={() => permissionMutation.mutate({ id: selected.id, code, grant: false })}
                  />
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Select
                label="Add a permission"
                className="min-w-64 flex-1"
                selectedKey={permissionToAdd || null}
                onSelectionChange={(key) => setPermissionToAdd(String(key ?? ""))}
              >
                {addablePermissions.map((permission) => (
                  <SelectItem key={permission.code} id={permission.code} textValue={permission.code}>
                    {permission.code} - {permission.description}
                  </SelectItem>
                ))}
              </Select>
              <Button
                variant="secondary"
                size="small"
                leadingIcon={RiAddLine}
                disabled={!selected || !permissionToAdd || permissionMutation.isPending}
                onClick={() =>
                  selected && permissionMutation.mutate({ id: selected.id, code: permissionToAdd, grant: true })
                }
              >
                Grant
              </Button>
            </div>
            {selected && rolePermissions.size > 0 && (
              <p className="text-caption-1-regular text-text-tertiary">
                Effective coverage from current roles: {rolePermissions.size} permission
                {rolePermissions.size === 1 ? "" : "s"}. Granting a code the roles already include has no
                extra effect.
              </p>
            )}
          </section>
        </ModalBody>
      </Modal>
    </div>
  );
}
