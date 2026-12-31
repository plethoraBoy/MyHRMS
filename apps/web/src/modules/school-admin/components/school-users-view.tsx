"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { RiAddLine, RiDeleteBinLine, RiEditLine, RiTeamLine } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { roleChipStyle } from "@/lib/role-color";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { useAuth } from "@/stores/auth-store";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { useDebouncedValue } from "@/lib/use-debounced-value";

function roleLabel(role: string): string {
  return role
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function SchoolUsersView() {
  const queryClient = useQueryClient();
  const currentUser = useAuth((state) => state.user);
  const user = currentUser;
  const { data: rolesData } = useAccessRoles({ per_page: 200 });
  const roles = rolesData?.data ?? [];

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);

  const { data, isLoading, isError, refetch } = useAccessUsers({
    page,
    per_page: perPage,
    search: debouncedSearch.trim() || undefined,
  });
  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? rows.length;
  const totalPages = Math.max(Math.ceil(total / perPage), 1);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["access", "users"] });

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<{ roles: string[]; status: string }>({
    roles: [],
    status: "active",
  });
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [status, setStatus] = useState("active");

  const openCreate = () => {
    setEditingId(null);
    setFullName("");
    setEmail("");
    setPassword("");
    setSelectedRoles([]);
    setStatus("active");
    setOpen(true);
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setFullName(row.full_name ?? "");
    setEmail(row.email ?? "");
    setPassword("");
    setSelectedRoles(row.roles ?? []);
    setStatus(row.status ?? "active");
    setEditingOriginal({ roles: row.roles ?? [], status: row.status ?? "active" });
    setOpen(true);
  };

  const saveMutate = useMutation({
    mutationFn: async () => {
      if (!editingId) {
        await api.createAccessUser({
          email: email.trim(),
          full_name: fullName.trim(),
          password,
          roles: selectedRoles,
        });
        return;
      }
      // No direct user-update endpoint: sync roles + status via access APIs.
      const currentRoles = editingOriginal.roles;
      for (const role of selectedRoles) {
        if (!currentRoles.includes(role)) await api.grantAccessRole(editingId, role);
      }
      for (const role of currentRoles) {
        if (!selectedRoles.includes(role)) await api.revokeAccessRole(editingId, role);
      }
      if (editingOriginal.status !== status) {
        await api.setAccessUserStatus(editingId, status);
      }
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      toast.success(editingId ? "User updated" : "User created");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to save user"),
  });

  const suspendMutate = useMutation({
    mutationFn: (id: string) => api.setAccessUserStatus(id, "suspended"),
    onSuccess: () => {
      invalidate();
      toast.success("User suspended");
    },
    onError: (err: any) => toast.error(err.message ?? "Failed to suspend user"),
  });

  const toggleRole = (role: string, checked: boolean) => {
    setSelectedRoles((current) =>
      checked ? [...current, role] : current.filter((item) => item !== role),
    );
  };

  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.schoolUsersManage);

  const columns: DataTableColumn<any>[] = [
    {
      id: "name",
      isRowHeader: true,
      header: "Name",
      cell: (row: any) => <span className="font-medium text-text-primary">{row.full_name}</span>,
    },
    { id: "email", header: "Email", cell: (row: any) => <span className="text-text-secondary">{row.email}</span> },
    {
      id: "role",
      header: "Roles",
      cell: (row: any) => {
        const rowRoles: string[] = row.roles ?? [];
        if (rowRoles.length === 0) return <span className="text-text-tertiary">No roles</span>;
        return (
          <span className="flex flex-wrap gap-1">
            {rowRoles.map((role) => {
              const s = roleChipStyle(role);
              return (
                <Chip key={role} variant={s.variant} color={s.color}>
                  {roleLabel(role)}
                </Chip>
              );
            })}
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={row.status === "active" ? "success" : row.status === "suspended" ? "warning" : "neutral"}>
          {row.status.charAt(0).toUpperCase() + row.status.slice(1)}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolUsersManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.full_name}`} title={`Edit ${row.full_name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          {row.email !== currentUser?.email && row.status === "active" && (
            <PermissionGate permissions={permissions} require={PERMISSIONS.schoolUsersManage} fallback={null}>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiDeleteBinLine}
                aria-label={`Suspend ${row.full_name}`}
                title={`Suspend ${row.full_name}`}
                className="text-text-error-primary"
                onClick={() => {
                  if (window.confirm("Suspend this user? They will no longer be able to sign in.")) {
                    suspendMutate.mutate(row.id);
                  }
                }}
              />
            </PermissionGate>
          )}
        </div>
      ),
    },
  ];

  const roleOptions = useMemo(() => roles, [roles]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Users"
        description="People who can sign in to this workspace, with their roles and account status."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.schoolUsersManage} fallback={null}>
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
              Add user
            </Button>
          </PermissionGate>
        }
      />

      <DataTable
        aria-label="Users"
        columns={columns}
        rows={rows}
        rowId={(row: any) => row.id}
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
                placeholder="Search users"
                aria-label="Search users"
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
              <span className="hidden text-body-2-regular text-text-secondary sm:inline">per page</span>
            </span>
          </>
        }
        error={
          isError ? (
            <ErrorState
              title="Could not load users"
              message="The users request failed. Check your connection and try again."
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
            icon={RiTeamLine}
            title={search ? "No users match your search" : "No users yet"}
            body={
              search
                ? "Try a different search term, or clear the search."
                : "Add the first user so staff can sign in and start using the workspace."
            }
            action={
              search ? (
                <Button variant="secondary" size="small" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              ) : canManage ? (
                <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
                  Add your first user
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
            <Pagination aria-label="Users pages" page={page} totalPages={totalPages} onChange={setPage} className="w-auto" />
          </div>
        }
      />

      <Drawer size="lg" isOpen={open} onOpenChange={setOpen}>
        <DrawerHeader
          title={editingId ? "Edit user" : "Add user"}
          description={
            editingId
              ? "Change this user's roles or account status."
              : "Create a sign-in for a staff member and give them at least one role."
          }
        />
        <DrawerBody className="flex flex-col gap-4 py-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Full name"
              value={fullName}
              onChange={(v: string) => setFullName(v)}
              isDisabled={Boolean(editingId)}
            />
            <Input
              label="Email"
              value={email}
              onChange={(v: string) => setEmail(v)}
              isDisabled={Boolean(editingId)}
              placeholder="name@school.edu"
            />
          </div>
          {!editingId && (
            <Input
              label="Password"
              value={password}
              onChange={(v: string) => setPassword(v)}
              type="password"
              hint="Share it with the user; they can change it after signing in."
            />
          )}
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-caption-1-semibold text-text-tertiary">Roles</p>
              <p className="text-caption-1-regular text-text-tertiary tabular-nums">
                {selectedRoles.length} selected
              </p>
            </div>
            <div className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-xl border border-separator-border p-2">
              {roleOptions.map((role) => (
                <Checkbox
                  key={role.name}
                  isSelected={selectedRoles.includes(role.name)}
                  onChange={(checked) => toggleRole(role.name, checked)}
                  className="w-full rounded-lg px-2 py-1.5 hover:bg-background-secondary-hover"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-body-2-regular text-text-primary">
                      {role.label ?? roleLabel(role.name)}
                    </span>
                    <span className="shrink-0 font-mono text-caption-1-regular text-text-tertiary">
                      {role.name}
                    </span>
                  </span>
                </Checkbox>
              ))}
              {roleOptions.length === 0 && (
                <p className="py-3 text-center text-body-2-regular text-text-tertiary">
                  No roles available. Create a role first.
                </p>
              )}
            </div>
          </div>
          {editingId && (
            <Select label="Status" selectedKey={status} onSelectionChange={(key) => setStatus(key ? String(key) : "active")} className="w-full">
              <SelectItem id="active">Active</SelectItem>
              <SelectItem id="suspended">Suspended</SelectItem>
            </Select>
          )}
        </DrawerBody>
        <DrawerFooter>
          <Button variant="ghost" size="small" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={
              saveMutate.isPending ||
              (!editingId && (!fullName.trim() || !email.trim() || password.length < 1))
            }
            onClick={() => saveMutate.mutate()}
          >
            {editingId ? "Save changes" : "Add user"}
          </Button>
        </DrawerFooter>
      </Drawer>
    </div>
  );
}
