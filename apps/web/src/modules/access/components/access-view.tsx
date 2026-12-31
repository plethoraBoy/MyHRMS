"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiCloseLine, RiKey2Line, RiShieldUserLine, RiUserAddLine } from "@/lib/icons";

import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@workspace/ui/components/base/modal/modal";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { humanize } from "@workspace/shared/format";
import type { AccessRoleRow, AccessUserRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useAccessPermissions, useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { ROLE_CHIP_COLORS, isRoleChipColor, roleChipStyle, uniqueRoleChipStyles, type RoleChipStyle } from "@/lib/role-color";
import { ConfirmDialog } from "@/components/confirm-dialog";

/**
 * Role colour encodes privilege level, not a random palette slot: workspace
 * administrators are blue, other elevated HR roles purple, everything else
 * (including custom roles) neutral. Colour therefore means the same thing in
 * every row and flips correctly in dark mode.
 */
const ELEVATED_ROLES = ["hr_manager", "hr_executive", "manager"];

/** Deterministic semantic role color (same role => same color, different roles => different color). */
function RoleBadge({ role, style, color }: { role: string; style?: RoleChipStyle; color?: string | null }) {
  const s = style ?? roleChipStyle(role);
  const picked = color && isRoleChipColor(color) ? color : s.color;
  return (
    <Chip variant={s.variant} color={picked}>
      {humanize(role)}
    </Chip>
  );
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
  const [userSearch, setUserSearch] = useState("");
  const [roleSearch, setRoleSearch] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [newUser, setNewUser] = useState({ full_name: "", email: "", password: "", role: "employee" });
  const [createError, setCreateError] = useState<string | null>(null);

  const [roleOpen, setRoleOpen] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRolePerms, setNewRolePerms] = useState<string[]>([]);
  const [newRoleColor, setNewRoleColor] = useState<string>("blue");
  const [roleError, setRoleError] = useState<string | null>(null);

  const [editRole, setEditRole] = useState<{ name: string; permissions: string[] } | null>(null);
  const [editRolePerms, setEditRolePerms] = useState<string[]>([]);
  const [editRoleColor, setEditRoleColor] = useState<string>("blue");
  const [editRoleError, setEditRoleError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["access"] });
  const fail = (err: unknown) => {
    const message = err instanceof ApiError ? err.message : "Unable to update access";
    setError(message);
    toast.error(message);
  };

  const roleMutation = useMutation({
    mutationFn: ({ id, role, grant }: { id: string; role: string; grant: boolean }) =>
      grant ? api.grantAccessRole(id, role) : api.revokeAccessRole(id, role),
    onSuccess: (_data, vars) => {
      setError(null);
      toast.success(vars.grant ? "Role granted." : "Role revoked.");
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
      toast.success(vars.grant ? "Permission granted." : "Permission revoked.");
      refresh();
    },
    onError: fail,
  });

  const grantAllMutation = useMutation({
    mutationFn: (id: string) => api.grantAllAccessPermissions(id),
    onSuccess: () => {
      setError(null);
      toast.success("All permissions granted.");
      refresh();
    },
    onError: fail,
  });

  const createUserMutation = useMutation({
    mutationFn: () => api.createAccessUser({ ...newUser, roles: newUser.role ? [newUser.role] : [] }),
    onSuccess: () => {
      setCreateOpen(false);
      setNewUser({ full_name: "", email: "", password: "", role: "employee" });
      setCreateError(null);
      toast.success("User created.");
      refresh();
    },
    onError: (err) => setCreateError(err instanceof ApiError ? err.message : "Unable to create user"),
  });

  const createRoleMutation = useMutation({
    mutationFn: () => api.createAccessRole({ name: newRoleName, permissions: newRolePerms, color: newRoleColor }),
    onSuccess: () => {
      setRoleOpen(false);
      setNewRoleName("");
      setNewRolePerms([]);
      setNewRoleColor("blue");
      setRoleError(null);
      toast.success("Role created.");
      refresh();
    },
    onError: (err) => setRoleError(err instanceof ApiError ? err.message : "Unable to create role"),
  });

  const updateRoleMutation = useMutation({
    mutationFn: () => api.updateAccessRole(editRole!.name, { permissions: editRolePerms, color: editRoleColor }),
    onSuccess: () => {
      setEditRole(null);
      setEditRolePerms([]);
      setEditRoleColor("blue");
      setEditRoleError(null);
      toast.success("Role updated.");
      refresh();
    },
    onError: (err) => setEditRoleError(err instanceof ApiError ? err.message : "Unable to update role"),
  });

  const deleteRoleMutation = useMutation({
    mutationFn: (name: string) => api.deleteAccessRole(name),
    onSuccess: () => {
      toast.success("Role deleted.");
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to delete role"),
  });

  const rows = users.data?.data ?? [];
  const selected = rows.find((user) => user.id === selectedId) ?? null;
  const roleList = roles.data?.data ?? [];
  const permissionList = permissions.data?.data ?? [];
  const roleStyleMap = useMemo(() => {
    const names = [...roleList.map((r) => r.name), ...rows.flatMap((u) => u.roles)];
    return uniqueRoleChipStyles(names);
  }, [roleList, rows]);
  const roleColorByName = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const r of roleList) m.set(r.name, r.color ?? null);
    return m;
  }, [roleList]);
  const userQuery = userSearch.trim().toLowerCase();
  const roleQuery = roleSearch.trim().toLowerCase();
  const visibleUsers = userQuery
    ? rows.filter((row) =>
        [row.full_name, row.email, ...row.roles].some((value) =>
          value.toLowerCase().includes(userQuery),
        ),
      )
    : rows;
  const visibleRoles = roleQuery
    ? roleList.filter((row) => row.name.toLowerCase().includes(roleQuery))
    : roleList;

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

  const toggleNewRolePerm = (code: string) => {
    setNewRolePerms((current) => (current.includes(code) ? current.filter((c) => c !== code) : [...current, code]));
  };

  const toggleEditRolePerm = (code: string) => {
    setEditRolePerms((current) => (current.includes(code) ? current.filter((c) => c !== code) : [...current, code]));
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
            row.roles.map((role) => <RoleBadge key={role} role={role} style={roleStyleMap[role]} color={roleColorByName.get(role)} />)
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

  const roleColumns: DataTableColumn<AccessRoleRow>[] = [
    {
      id: "role",
      header: "Role",
      isRowHeader: true,
      cell: (row) => <RoleBadge role={row.name} style={roleStyleMap[row.name]} color={row.color} />,
    },
    {
      id: "count",
      header: "Permissions",
      cell: (row) => <span className="text-body-2-regular text-text-secondary">{row.permissions.length}</span>,
    },
    {
      id: "preview",
      header: "Covers",
      cell: (row) => (
        <span className="block max-w-xl truncate text-caption-1-regular text-text-tertiary">
          {row.permissions.length === 0 ? "-" : row.permissions.join(", ")}
        </span>
      ),
    },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.name === "super_admin" ? (
          <span className="text-caption-1-regular text-text-tertiary">Protected</span>
        ) : (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setEditRole({ name: row.name, permissions: row.permissions });
                setEditRolePerms(row.permissions);
                setEditRoleColor(row.color && isRoleChipColor(row.color) ? row.color : (roleStyleMap[row.name]?.color ?? "blue"));
                setEditRoleError(null);
              }}
            >
              Edit
            </Button>
            {row.is_custom && (
              <Button
                variant="danger"
                size="xs"
                disabled={deleteRoleMutation.isPending}
                onClick={() => setDeleteConfirm(row.name)}
              >
                Delete
              </Button>
            )}
          </div>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Access"
        description="Users, roles and permissions for this workspace. Changes apply at the next sign-in."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="small" leadingIcon={RiShieldUserLine} onClick={() => setRoleOpen(true)}>
              Create role
            </Button>
            <Button variant="primary" size="small" leadingIcon={RiUserAddLine} onClick={() => setCreateOpen(true)}>
              Create user
            </Button>
          </div>
        }
      />

      <Tabs aria-label="Access views">
        <TabList>
          <Tab id="users" count={rows.length}>Users</Tab>
          <Tab id="roles" count={roleList.length}>Roles</Tab>
        </TabList>
        <TabPanel id="users">
          {users.isLoading ? (
            <SectionCard>
              <div className="flex flex-col gap-3 p-5">
                <Skeleton shape="text" className="h-10 w-full" />
                <Skeleton shape="text" className="h-10 w-full" />
                <Skeleton shape="text" className="h-10 w-full" />
              </div>
            </SectionCard>
          ) : users.isError ? (
            <SectionCard>
              <ErrorState
                message="Access management requires the auth.access.manage permission."
                retry={
                  <Button variant="secondary" size="small" onClick={() => users.refetch()}>
                    Try again
                  </Button>
                }
              />
            </SectionCard>
          ) : (
            <DataTable<AccessUserRow>
              aria-label="Users and access"
              columns={columns}
              rows={visibleUsers}
              rowId={(row) => row.id}
              toolbar={
                <>
                  <SearchField
                    aria-label="Search users"
                    placeholder="Search name, email or role"
                    value={userSearch}
                    onChange={setUserSearch}
                    size="small"
                    className="min-w-56 flex-1"
                  />
                  <span className="text-caption-1-regular text-text-tertiary">
                    {visibleUsers.length} of {rows.length}
                  </span>
                </>
              }
              empty={
                <EmptyState
                  icon={RiKey2Line}
                  title={userQuery ? "No matching users" : "No users"}
                  body={
                    userQuery
                      ? "Try a different name, email or role."
                      : "Create a user to give someone access to this workspace."
                  }
                />
              }
            />
          )}
        </TabPanel>
        <TabPanel id="roles">
          {roles.isLoading ? (
            <SectionCard>
              <div className="flex flex-col gap-3 p-5">
                <Skeleton shape="text" className="h-10 w-full" />
                <Skeleton shape="text" className="h-10 w-full" />
              </div>
            </SectionCard>
          ) : roles.isError ? (
            <SectionCard>
              <ErrorState
                message="Roles could not be loaded."
                retry={
                  <Button variant="secondary" size="small" onClick={() => roles.refetch()}>
                    Try again
                  </Button>
                }
              />
            </SectionCard>
          ) : (
            <DataTable<AccessRoleRow>
              aria-label="Roles"
              columns={roleColumns}
              rows={visibleRoles}
              rowId={(row) => row.name}
              toolbar={
                <>
                  <SearchField
                    aria-label="Search roles"
                    placeholder="Search roles"
                    value={roleSearch}
                    onChange={setRoleSearch}
                    size="small"
                    className="min-w-56 flex-1"
                  />
                  <span className="text-caption-1-regular text-text-tertiary">
                    {visibleRoles.length} of {roleList.length}
                  </span>
                </>
              }
              empty={
                <EmptyState
                  icon={RiShieldUserLine}
                  title={roleQuery ? "No matching roles" : "No roles"}
                  body={
                    roleQuery
                      ? "Try a different role name."
                      : "Create a role to define a permission set."
                  }
                />
              }
            />
          )}
        </TabPanel>
      </Tabs>

      <Modal size="lg" isOpen={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <ModalHeader title={selected ? selected.full_name : "Manage access"} description={selected?.email ?? ""} />
        <ModalBody className="flex flex-col gap-6 py-2">
          {error && <p className="text-body-2-regular text-text-error-primary">{error}</p>}

          <section className="flex flex-col gap-2">
            <h2 className="text-title-3-semibold text-text-primary">Roles</h2>
            <p className="text-caption-1-regular text-text-tertiary">A user keeps the union of every assigned role&apos;s permissions.</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {roleList.map((role) => {
                const checked = selected?.roles.includes(role.name) ?? false;
                const selfLastRole =
                  selected?.id === currentUser?.userId && checked && (selected?.roles.length ?? 0) <= 1;
                return (
                  <div key={role.name} className="flex flex-col gap-1 rounded-xl border border-border-button-default p-3">
                    <Checkbox
                      isSelected={checked}
                      isDisabled={roleMutation.isPending || selfLastRole}
                      onChange={(next) => toggleRole(role.name, next)}
                    >
                      {humanize(role.name)}
                    </Checkbox>
                    <span className="text-caption-1-regular text-text-tertiary">{role.permissions.length} permissions</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-title-3-semibold text-text-primary">Extra permissions</h2>
                <p className="text-caption-1-regular text-text-tertiary">
                  One-off grants on top of roles. Use a role when several people need the same set.
                </p>
              </div>
              <Button
                variant="secondary"
                size="xs"
                disabled={!selected || grantAllMutation.isPending}
                onClick={() => selected && grantAllMutation.mutate(selected.id)}
              >
                Grant all
              </Button>
            </div>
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
                    variant="danger"
                    size="xs"
                    iconOnly
                    aria-label={`Remove ${code}`}
                    leadingIcon={RiCloseLine}
                    disabled={permissionMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Remove permission "${code}" from this role?`)) {
                        permissionMutation.mutate({ id: selected.id, code, grant: false });
                      }
                    }}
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
                onClick={() => selected && permissionMutation.mutate({ id: selected.id, code: permissionToAdd, grant: true })}
              >
                Grant
              </Button>
            </div>
            {selected && rolePermissions.size > 0 && (
              <p className="text-caption-1-regular text-text-tertiary">
                Effective coverage from current roles: {rolePermissions.size} permission{rolePermissions.size === 1 ? "" : "s"}.
              </p>
            )}
          </section>
        </ModalBody>
      </Modal>

      <Modal size="md" isOpen={createOpen} onOpenChange={setCreateOpen}>
        <ModalHeader title="Create user" description="Creates a sign-in account in this tenant." />
        <ModalBody className="flex flex-col gap-4 py-2">
          {createError && <p className="text-body-2-regular text-text-error-primary">{createError}</p>}
          <Input label="Full name" value={newUser.full_name} onChange={(v) => setNewUser((s) => ({ ...s, full_name: v }))} />
          <Input label="Email" type="email" value={newUser.email} onChange={(v) => setNewUser((s) => ({ ...s, email: v }))} />
          <Input
            label="Password"
            type="password"
            value={newUser.password}
            onChange={(v) => setNewUser((s) => ({ ...s, password: v }))}
            hint="At least 12 characters."
          />
          <Select
            label="Role"
            selectedKey={newUser.role}
            onSelectionChange={(key) => setNewUser((s) => ({ ...s, role: String(key ?? "employee") }))}
          >
            {roleList.map((role) => (
              <SelectItem key={role.name} id={role.name} textValue={role.name}>
                {humanize(role.name)}
              </SelectItem>
            ))}
          </Select>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button
            variant="primary"
            size="small"
            disabled={createUserMutation.isPending || !newUser.full_name || !newUser.email || newUser.password.length < 12}
            onClick={() => createUserMutation.mutate()}
          >
            {createUserMutation.isPending ? "Creating..." : "Create user"}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal size="lg" isOpen={roleOpen} onOpenChange={setRoleOpen}>
        <ModalHeader title="Create role" description="A tenant role groups permissions you can assign to users." />
        <ModalBody className="flex flex-col gap-4 py-2">
          {roleError && <p className="text-body-2-regular text-text-error-primary">{roleError}</p>}
          <Input
            label="Role name"
            value={newRoleName}
            onChange={setNewRoleName}
            hint="Lowercase letters, numbers, underscores."
            placeholder="e.g. finance_viewer"
          />
          <div className="flex flex-col gap-2">
            <p className="text-body-2-medium text-text-primary">Color</p>
            <div className="flex flex-wrap gap-2">
              {ROLE_CHIP_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewRoleColor(c)}
                  className={`rounded-full ${newRoleColor === c ? "ring-2 ring-text-brand-primary ring-offset-1" : ""}`}
                  aria-label={c}
                  title={c}
                >
                  <Chip variant={newRoleColor === c ? "bold" : "subtle"} color={c}>{c}</Chip>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-body-2-medium text-text-primary">Permissions</p>
              <div className="flex gap-2">
                <Button variant="ghost" size="xs" onClick={() => setNewRolePerms(permissionList.map((p) => p.code))}>Select all</Button>
                <Button variant="ghost" size="xs" onClick={() => setNewRolePerms([])}>Clear</Button>
              </div>
            </div>
            <div className="grid max-h-72 grid-cols-1 gap-2 overflow-auto rounded-xl border border-border-button-default p-3 sm:grid-cols-2">
              {permissionList.map((permission) => (
                <Checkbox
                  key={permission.code}
                  isSelected={newRolePerms.includes(permission.code)}
                  onChange={() => toggleNewRolePerm(permission.code)}
                >
                  <span className="flex flex-col">
                    <span className="text-caption-1-medium text-text-primary">{permission.code}</span>
                    <span className="text-caption-2-regular text-text-tertiary">{permission.description}</span>
                  </span>
                </Checkbox>
              ))}
            </div>
            <p className="text-caption-1-regular text-text-tertiary">{newRolePerms.length} selected.</p>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setRoleOpen(false)}>Cancel</Button>
          <Button
            variant="primary"
            size="small"
            disabled={createRoleMutation.isPending || !newRoleName.trim()}
            onClick={() => createRoleMutation.mutate()}
          >
            {createRoleMutation.isPending ? "Creating..." : "Create role"}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal size="lg" isOpen={editRole !== null} onOpenChange={(open) => !open && setEditRole(null)}>
        <ModalHeader
          title={editRole ? `Edit ${humanize(editRole.name)}` : "Edit role"}
          description={
            editRole && roleList.find((r) => r.name === editRole.name && !r.is_custom)
              ? "Built-in role: saving creates a tenant-specific copy with these permissions for this organization only. Other tenants keep the default."
              : "Update the permissions for this role. Changes apply at next sign-in."
          }
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          {editRoleError && <p className="text-body-2-regular text-text-error-primary">{editRoleError}</p>}
          <div className="flex flex-col gap-2">
            <p className="text-body-2-medium text-text-primary">Color</p>
            <div className="flex flex-wrap gap-2">
              {ROLE_CHIP_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setEditRoleColor(c)}
                  className={`rounded-full ${editRoleColor === c ? "ring-2 ring-text-brand-primary ring-offset-1" : ""}`}
                  aria-label={c}
                  title={c}
                >
                  <Chip variant={editRoleColor === c ? "bold" : "subtle"} color={c}>{c}</Chip>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-body-2-medium text-text-primary">Permissions</p>
              <div className="flex gap-2">
                <Button variant="ghost" size="xs" onClick={() => setEditRolePerms(permissionList.map((p) => p.code))}>Select all</Button>
                <Button variant="ghost" size="xs" onClick={() => setEditRolePerms([])}>Clear</Button>
              </div>
            </div>
            <div className="grid max-h-72 grid-cols-1 gap-2 overflow-auto rounded-xl border border-border-button-default p-3 sm:grid-cols-2">
              {permissionList.map((permission) => (
                <Checkbox
                  key={permission.code}
                  isSelected={editRolePerms.includes(permission.code)}
                  onChange={() => toggleEditRolePerm(permission.code)}
                >
                  <span className="flex flex-col">
                    <span className="text-caption-1-medium text-text-primary">{permission.code}</span>
                    <span className="text-caption-2-regular text-text-tertiary">{permission.description}</span>
                  </span>
                </Checkbox>
              ))}
            </div>
            <p className="text-caption-1-regular text-text-tertiary">{editRolePerms.length} selected.</p>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="small" onClick={() => setEditRole(null)}>Cancel</Button>
          <Button
            variant="primary"
            size="small"
            disabled={updateRoleMutation.isPending || !editRole}
            onClick={() => updateRoleMutation.mutate()}
          >
            {updateRoleMutation.isPending ? "Saving..." : "Save changes"}
          </Button>
        </ModalFooter>
      </Modal>

      <ConfirmDialog
        open={deleteConfirm !== null}
        title="Delete role?"
        description={`This permanently removes the role "${deleteConfirm ?? ""}".`}
        confirmLabel="Delete role"
        onCancel={() => setDeleteConfirm(null)}
        onConfirm={() => {
          if (deleteConfirm !== null) deleteRoleMutation.mutate(deleteConfirm);
          setDeleteConfirm(null);
        }}
      />
    </div>
  );
}
