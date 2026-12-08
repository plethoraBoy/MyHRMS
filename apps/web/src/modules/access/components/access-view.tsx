"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiCloseLine, RiKey2Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Modal, ModalBody, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import type { AccessUserRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useAccessPermissions, useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";

import { useAuth } from "@/lib/auth-store";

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
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : "Unable to update access");

  const roleMutation = useMutation({
    mutationFn: ({ id, role, grant }: { id: string; role: string; grant: boolean }) =>
      grant ? api.grantAccessRole(id, role) : api.revokeAccessRole(id, role),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: fail,
  });

  const permissionMutation = useMutation({
    mutationFn: ({ id, code, grant }: { id: string; code: string; grant: boolean }) =>
      grant ? api.grantAccessPermission(id, code) : api.revokeAccessPermission(id, code),
    onSuccess: () => {
      setPermissionToAdd("");
      setError(null);
      refresh();
    },
    onError: fail,
  });

  const selected = (users.data?.data ?? []).find((user) => user.id === selectedId) ?? null;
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
          {row.roles.length === 0
            ? "—"
            : row.roles.map((role) => (
                <span
                  key={role}
                  className="rounded-md bg-background-secondary-default px-2 py-0.5 text-caption-1-medium text-text-secondary"
                >
                  {role.replaceAll("_", " ")}
                </span>
              ))}
        </div>
      ),
    },
    {
      id: "extra",
      header: "Extra permissions",
      cell: (row) =>
        row.extra_permissions.length === 0 ? (
          <span className="text-text-tertiary">—</span>
        ) : (
          <span className="text-body-2-regular text-text-secondary">
            {row.extra_permissions.length} granted
          </span>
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

      <p className="rounded-xl border border-border-secondary bg-background-secondary-default px-4 py-3 text-body-2-regular text-text-secondary">
        Changes are stored immediately and take effect at the user&apos;s next sign-in, because permissions
        travel inside the session token. Page visibility is a convenience; every API call is checked
        against the same permission on the server.
      </p>

      <div className="rounded-xl border border-border-secondary bg-background-primary-default">
        <DataTable<AccessUserRow>
          aria-label="Users and access"
          columns={columns}
          rows={users.data?.data ?? []}
          rowId={(row) => row.id}
          empty={
            <EmptyState
              icon={RiKey2Line}
              title="No users to manage"
              body={
                users.isError
                  ? "Access management requires the auth.access.manage permission."
                  : "Users appear here once they sign in or are provisioned."
              }
            />
          }
        />
      </div>

      <Modal size="lg" isOpen={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <ModalHeader
          title={selected ? selected.full_name : "Manage access"}
          description={selected?.email ?? ""}
        />
        <ModalBody className="flex flex-col gap-6 py-2">
          {error && <p className="text-body-2-regular text-text-danger-primary">{error}</p>}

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
                  <div key={role.name} className="flex flex-col gap-1 rounded-lg border border-border-secondary p-3">
                    <Checkbox
                      isSelected={checked}
                      isDisabled={roleMutation.isPending || selfLastRole}
                      onChange={(next) => toggleRole(role.name, next)}
                    >
                      {role.name.replaceAll("_", " ")}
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
                  className="flex items-center gap-1 rounded-md bg-background-secondary-default py-1 ps-2 pe-1 text-caption-1-medium text-text-secondary"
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
                    {permission.code} — {permission.description}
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
