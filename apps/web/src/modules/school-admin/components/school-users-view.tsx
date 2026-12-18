"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { RiAddLine, RiDeleteBinLine, RiEditLine, RiTeamLine } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { Modal, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { useAuth } from "@/stores/auth-store";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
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

  const { data, isLoading } = useAccessUsers({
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

  const columns: DataTableColumn<any>[] = [
    {
      id: "name", isRowHeader: true,
      header: "Name",
      cell: (row: any) => <span className="font-medium text-text-primary">{row.full_name}</span>,
    },
    { id: "email", header: "Email", cell: (row: any) => row.email },
    { id: "mobile", header: "Mobile", cell: () => <span className="text-text-tertiary">-</span> },
    {
      id: "role",
      header: "Role",
      cell: (row: any) => {
        const role = row.roles?.[0];
        return role ? (
          <span className="inline-flex rounded-md bg-accent-800 px-2 py-0.5 text-caption-1-medium text-text-white">
            {roleLabel(role)}
          </span>
        ) : (
          <span className="text-text-tertiary">-</span>
        );
      },
    },
    { id: "school", header: "School", cell: () => "All Schools" },
    {
      id: "status",
      header: "Status",
      cell: (row: any) => (
        <StatusBadge tone={row.status === "active" ? "success" : "neutral"}>
          {row.status.charAt(0).toUpperCase() + row.status.slice(1)}
        </StatusBadge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (row: any) => (
        <div className="flex items-center justify-end gap-1">
          <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolUsersManage} fallback={null}>
            <Button variant="ghost" size="xs" iconOnly leadingIcon={RiEditLine} aria-label={`Edit ${row.full_name}`} title={`Edit ${row.full_name}`} onClick={() => openEdit(row)} />
          </PermissionGate>
          {row.email !== currentUser?.email && (
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolUsersManage} fallback={null}>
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

  const pageButtonClass = (active: boolean, disabled: boolean) =>
    cx(
      "flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-2-medium outline-none transition-colors",
      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
      active
        ? "border-accent-600 bg-accent-800 text-text-white"
        : "border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-secondary-hover",
      disabled && "cursor-not-allowed opacity-40 hover:bg-background-primary-default",
    );

  const roleOptions = useMemo(() => roles, [roles]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiTeamLine className="size-6 text-accent-600" aria-hidden />
          Users
        </h1>
        <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.schoolUsersManage} fallback={null}>
          <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={openCreate}>
            Add User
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
                placeholder="Search users..."
                aria-label="Search users"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
              Loading…
            </div>
          ) : (
            <DataTable flush
              aria-label="Users"
              columns={columns}
              rows={rows}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No users" body="No school users found." />}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-2-regular text-text-secondary">
              {total === 0
                ? "Showing 0 of 0 entries"
                : `Showing ${(page - 1) * perPage + 1} to ${Math.min(page * perPage, total)} of ${total} ${total === 1 ? "entry" : "entries"}`}
            </p>
            <nav aria-label="Users pages" className="flex items-center gap-1.5">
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
        <ModalHeader title={editingId ? "Edit User" : "Add User"}>
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Full Name *</label>
              <Input value={fullName} onChange={(v: string) => setFullName(v)} isDisabled={Boolean(editingId)} />
            </div>
            <div>
              <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Email *</label>
              <Input value={email} onChange={(v: string) => setEmail(v)} isDisabled={Boolean(editingId)} placeholder="name@school.edu" />
            </div>
            {!editingId && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Password *</label>
                <Input value={password} onChange={(v: string) => setPassword(v)} type="password" />
              </div>
            )}
            <div>
              <p className="mb-2 text-caption-1-semibold text-text-tertiary">Roles</p>
              <div className="flex flex-col gap-1 rounded-xl border border-separator-border p-2">
                {roleOptions.map((role) => (
                  <label
                    key={role.name}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-body-2-regular text-text-primary hover:bg-background-secondary-hover"
                  >
                    <input
                      type="checkbox"
                      checked={selectedRoles.includes(role.name)}
                      onChange={(event) => toggleRole(role.name, event.target.checked)}
                      className="size-4 shrink-0 accent-accent-600"
                    />
                    <span className="min-w-0 flex-1 truncate">{role.label ?? roleLabel(role.name)}</span>
                    <span className="shrink-0 font-mono text-caption-1-regular text-text-tertiary">{role.name}</span>
                  </label>
                ))}
                {roleOptions.length === 0 && (
                  <p className="py-3 text-center text-body-2-regular text-text-tertiary">No roles available.</p>
                )}
              </div>
            </div>
            {editingId && (
              <div>
                <label className="mb-1 block text-caption-1-semibold text-text-tertiary">Status</label>
                <Select selectedKey={status} onSelectionChange={(key) => setStatus(key ? String(key) : "active")} className="w-full">
                  <SelectItem id="active">Active</SelectItem>
                  <SelectItem id="suspended">Suspended</SelectItem>
                </Select>
              </div>
            )}
          </div>
        </ModalHeader>
        <ModalFooter>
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
            {editingId ? "Save Changes" : "Add User"}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
