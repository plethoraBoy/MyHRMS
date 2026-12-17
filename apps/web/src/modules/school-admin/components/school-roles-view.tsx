"use client";
import { useAuth } from "@/stores/auth-store";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { RiAddLine, RiDeleteBinLine, RiEditLine, RiKey2Line, RiUserStarLine } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Modal, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useAccessPermissions, useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { useDebouncedValue } from "@/lib/use-debounced-value";

export function SchoolRolesView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const { data: permissionsData } = useAccessPermissions();

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data, isLoading } = useAccessRoles({
    page,
    per_page: perPage,
    search: debouncedSearch.trim() || undefined,
  });
  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const [open, setOpen] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [roleName, setRoleName] = useState("");
  const [label, setLabel] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["access", "roles"] });

  const saveMutate = useMutation({
    mutationFn: async (): Promise<void> => {
      if (editingName) {
        await api.updateAccessRole(editingName, {
          permissions: selectedPermissions,
          label: label.trim() || undefined,
        });
        return;
      }
      const slug =
        roleName.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "") ||
        label.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "");
      await api.createAccessRole({ name: slug, permissions: selectedPermissions });
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingName ? "Role updated" : "Role created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save role"),
  });

  const deleteMutate = useMutation({
    mutationFn: (name: string) => api.deleteAccessRole(name),
    onSuccess: () => {
      invalidate();
      toast.success("Role deleted");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to delete role"),
  });

  const openCreate = () => {
    setEditingName(null);
    setRoleName("");
    setLabel("");
    setSelectedPermissions([]);
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingName(row.name);
    setRoleName(row.name);
    setLabel(row.label ?? "");
    setSelectedPermissions(row.permissions ?? []);
    setOpen(true);
  };

  const togglePermission = (code: string, checked: boolean) => {
    setSelectedPermissions((current) =>
      checked ? [...current, code] : current.filter((item) => item !== code),
    );
  };

  const columns: DataTableColumn<any>[] = [
    {
      id: "name", isRowHeader: true,
      header: "Name",
      cell: (row: any) => (
        <span className="font-medium text-text-primary">{row.label ?? row.name}</span>
      ),
    },
    {
      id: "slug",
      header: "Slug",
      cell: (row: any) => (
        <span className="font-mono text-sm text-text-error-primary">{row.name}</span>
      ),
    },
    {
      id: "users",
      header: "Users",
      cell: (row: any) => (
        <span className="tabular-nums text-text-secondary">
          {row.user_count ?? 0}
        </span>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolRolesManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolRolesManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Delete ${row.name}`}
              title={`Delete ${row.name}`}
              className="text-text-error-primary"
              onClick={() => {
                if (window.confirm("Delete this role? Users may lose access.")) {
                  deleteMutate.mutate(row.name);
                }
              }}
            />
          </PermissionGate>
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolPermissionsManage} fallback={null}>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              leadingIcon={RiKey2Line}
              aria-label="Open permission matrix"
              title="Open permission matrix"
              onClick={() => router.push("/my-work/permissions")}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const pageButtonClass = (active: boolean, disabled: boolean) =>
    cx(
      "flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-2-medium outline-none transition-colors",
      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
      active
        ? "border-accent-600 bg-accent-600 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  const allPermissions = permissionsData?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiUserStarLine className="size-6 text-accent-600" aria-hidden />
          Roles
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolRolesManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            Add Role
          </Button>
        </PermissionGate>
      </div>

      <SectionCard className="p-5">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Select
                aria-label="Entries per page"
                selectedKey={String(perPage)}
                onSelectionChange={(key) => {
                  setPerPage(Number(key));
                  setPage(1);
                }}
                className="w-20"
              >
                {[5, 10, 25, 50, 100].map((count) => (
                  <SelectItem key={count} id={String(count)}>
                    {count}
                  </SelectItem>
                ))}
              </Select>
              <span className="text-body-2-regular text-text-secondary">entries per page</span>
            </div>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search..."
                aria-label="Search roles"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Roles"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.name}
              empty={<EmptyState title="No roles" body="No roles found." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Roles pages" className="flex items-center gap-1.5">
              <button type="button" aria-label="First page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage(1)}>«</button>
              <button type="button" aria-label="Previous page" className={pageButtonClass(false, page <= 1)} disabled={page <= 1} onClick={() => setPage((c) => Math.max(c - 1, 1))}>‹</button>
              <span aria-current="page" className={pageButtonClass(true, false)}>{page}</span>
              <button type="button" aria-label="Next page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage((c) => Math.min(c + 1, totalPages))}>›</button>
              <button type="button" aria-label="Last page" className={pageButtonClass(false, page >= totalPages)} disabled={page >= totalPages} onClick={() => setPage(totalPages)}>»</button>
            </nav>
          </div>
        </div>
      </SectionCard>

      <Modal isOpen={open} onOpenChange={setOpen}>
        <ModalHeader title={editingName ? "Edit Role" : "Add Role"}>
          <div className="space-y-4">
            {!editingName && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Role Name *</label>
                <Input value={roleName} onChange={(v: string) => setRoleName(v)} placeholder="e.g. Nurse" />
              </div>
            )}
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Label</label>
              <Input value={label} onChange={(v: string) => setLabel(v)} placeholder="Display name" />
            </div>
            <div>
              <p className="mb-2 text-caption-1-semibold text-text-tertiary">Permissions</p>
              <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-xl border border-separator-border p-2">
                {allPermissions.map((permission) => (
                  <label
                    key={permission.code}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-body-2-regular text-text-primary hover:bg-background-secondary-hover"
                  >
                    <input
                      type="checkbox"
                      checked={selectedPermissions.includes(permission.code)}
                      onChange={(event) => togglePermission(permission.code, event.target.checked)}
                      className="size-4 shrink-0 accent-accent-600"
                    />
                    <span className="min-w-0 flex-1 truncate">{permission.description || permission.code}</span>
                    <span className="shrink-0 font-mono text-caption-1-regular text-text-tertiary">
                      {permission.code}
                    </span>
                  </label>
                ))}
                {allPermissions.length === 0 && (
                  <p className="py-3 text-center text-body-2-regular text-text-tertiary">
                    No permissions available.
                  </p>
                )}
              </div>
            </div>
          </div>
        </ModalHeader>
        <ModalFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={saveMutate.isPending || (!editingName && !roleName.trim())}
            onClick={() => saveMutate.mutate()}
          >
            {editingName ? "Save Changes" : "Add Role"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
