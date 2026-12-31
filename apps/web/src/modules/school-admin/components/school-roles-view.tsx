"use client";
import { useAuth } from "@/stores/auth-store";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { RiAddLine, RiDeleteBinLine, RiEditLine, RiKey2Line, RiUserStarLine } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useAccessPermissions, useAccessRoles } from "@workspace/api-client/hooks";
import { ROLE_CHIP_COLORS, isRoleChipColor, roleChipStyle } from "@/lib/role-color";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { api } from "@workspace/api-client/client";
import { toast } from "@workspace/ui/components/base/toast/toast";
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

  const { data, isLoading, isError, refetch } = useAccessRoles({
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
  const [selectedColor, setSelectedColor] = useState<string>("blue");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["access", "roles"] });

  const saveMutate = useMutation({
    mutationFn: async (): Promise<void> => {
      if (editingName) {
        await api.updateAccessRole(editingName, {
          permissions: selectedPermissions,
          label: label.trim() || undefined,
          color: selectedColor,
        });
        return;
      }
      const slug =
        roleName.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "") ||
        label.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "");
      await api.createAccessRole({ name: slug, permissions: selectedPermissions, color: selectedColor });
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
    setSelectedColor("blue");
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingName(row.name);
    setRoleName(row.name);
    setLabel(row.label ?? "");
    setSelectedPermissions(row.permissions ?? []);
    setSelectedColor(row.color && isRoleChipColor(row.color) ? row.color : roleChipStyle(row.name).color);
    setOpen(true);
  };

  const togglePermission = (code: string, checked: boolean) => {
    setSelectedPermissions((current) =>
      checked ? [...current, code] : current.filter((item) => item !== code),
    );
  };

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolRolesManage);

  const columns: DataTableColumn<any>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Role",
      cell: (row: any) => {
        const s = roleChipStyle(row.name);
        const picked = row.color && isRoleChipColor(row.color) ? row.color : s.color;
        return (
        <div className="min-w-0">
          <p className="truncate">
            <Chip variant={s.variant} color={picked}>
              {row.label ?? row.name}
            </Chip>
          </p>
          <p className="truncate font-mono text-caption-1-regular text-text-tertiary">{row.name}</p>
        </div>
        );
      },
    },
    {
      id: "users",
      header: "Users",
      cell: (row: any) => (
        <span className="tabular-nums text-text-secondary">{row.user_count ?? 0}</span>
      ),
    },
    {
      id: "permissions",
      header: "Permissions",
      cell: (row: any) => {
        const count = (row.permissions ?? []).length;
        return count > 0 ? (
          <StatusBadge tone="info">
            {count} {count === 1 ? "permission" : "permissions"}
          </StatusBadge>
        ) : (
          <StatusBadge tone="neutral">No permissions</StatusBadge>
        );
      },
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolRolesManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolRolesManage} fallback={null}>
            <Button
              variant="danger"
              size="xs"
              iconOnly
              leadingIcon={RiDeleteBinLine}
              aria-label={`Delete ${row.name}`}
              title={`Delete ${row.name}`}
              onClick={() => {
                if (window.confirm("Delete this role? Users may lose access.")) {
                  deleteMutate.mutate(row.name);
                }
              }}
            />
          </PermissionGate>
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolPermissionsManage} fallback={null}>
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

  const allPermissions = permissionsData?.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Roles"
        description="Group permissions into roles, then assign roles to users."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolRolesManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              Add role
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="Roles"
        columns={columns}
        rows={rows}
        rowId={(row: any) => row.name}
        isLoading={isLoading}
        onResetFilters={search ? () => setSearch("") : undefined}
        filtersActive={search.trim() !== ""}
        toolbar={
          <>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(value: string) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder="Search roles"
                aria-label="Search roles"
              />
            </div>
            <span className="ms-auto flex items-center gap-2">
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
              <span className="hidden text-body-2-regular text-text-secondary sm:inline">
                per page
              </span>
            </span>
          </>
        }
        error={
          isError ? (
            <ErrorState
              title="Could not load roles"
              message="The roles request failed. Check your connection and try again."
              retry={
                <Button variant="secondary" size="small" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiUserStarLine}
            title={search ? "No roles match your search" : "No roles yet"}
            body={
              search
                ? "Try a different search term, or clear the search."
                : "Create a role to group permissions, then assign it to users."
            }
            action={
              search ? (
                <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  Add your first role
                </Button>
              ) : undefined
            }
          />
        }
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total}`}
            </p>
            <Pagination aria-label="Roles pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      <Drawer size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={editingName ? "Edit role" : "Add role"}
          description={
            editingName
              ? "Update the display name or what this role is allowed to do."
              : "Name the role, then pick the permissions it should grant."
          }
        />
        <DrawerBody className="flex flex-col gap-4 py-2">
          {!editingName && (
            <Input
              label="Role name"
              value={roleName}
              onChange={(v: string) => setRoleName(v)}
              placeholder="e.g. nurse"
              hint="Saved as a slug: lowercase, words separated by dashes."
            />
          )}
          <Input
            label="Display label"
            value={label}
            onChange={(v: string) => setLabel(v)}
            placeholder="e.g. School nurse"
          />
          <div className="flex flex-col gap-2">
            <p className="text-caption-1-semibold text-text-tertiary">Color</p>
            <div className="flex flex-wrap gap-2">
              {ROLE_CHIP_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setSelectedColor(c)}
                  className={`rounded-full ${selectedColor === c ? "ring-2 ring-text-brand-primary ring-offset-1" : ""}`}
                  aria-label={c}
                  title={c}
                >
                  <Chip variant={selectedColor === c ? "bold" : "subtle"} color={c}>{c}</Chip>
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-caption-1-semibold text-text-tertiary">Permissions</p>
              <p className="text-caption-1-regular text-text-tertiary tabular-nums">
                {selectedPermissions.length} of {allPermissions.length} selected
              </p>
            </div>
            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-xl border border-separator-border p-2">
              {allPermissions.map((permission) => (
                <Checkbox
                  key={permission.code}
                  isSelected={selectedPermissions.includes(permission.code)}
                  onChange={(checked) => togglePermission(permission.code, checked)}
                  className="w-full rounded-lg px-2 py-1.5 hover:bg-background-secondary-hover"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-body-2-regular text-text-primary">
                      {permission.description || permission.code}
                    </span>
                    <span className="shrink-0 font-mono text-caption-1-regular text-text-tertiary">
                      {permission.code}
                    </span>
                  </span>
                </Checkbox>
              ))}
              {allPermissions.length === 0 && (
                <p className="py-3 text-center text-body-2-regular text-text-tertiary">
                  No permissions available.
                </p>
              )}
            </div>
          </div>
        </DrawerBody>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={saveMutate.isPending || (!editingName && !roleName.trim())}
            onClick={() => saveMutate.mutate()}
          >
            {editingName ? "Save changes" : "Create role"}
          </Button>
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
