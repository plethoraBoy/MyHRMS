"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RiEditLine, RiKey2Line, RiShieldKeyholeLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { api, ApiError } from "@workspace/api-client/client";
import { useAccessPermissions, useAccessRoles, useAccessUsers } from "@workspace/api-client/hooks";
import { useAuth } from "@/stores/auth-store";
import { roleChipStyle } from "@/lib/role-color";
import { Chip } from "@workspace/ui/components/base/badges/chip";

const ADMIN_ROLES = ["tenant_admin", "super_admin"] as const;

/** "tenant_admin" → "Tenant admin" (sentence case, no raw codes in the UI). */
function roleLabel(value: string): string {
  return value.replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase());
}

/** F — platform administrators live in the platform tenant in the master DB,
 * so the generic access APIs are the platform IAM APIs for this workspace. */
export function PlatformAdminView() {
  const users = useAccessUsers();
  const roles = useAccessRoles();
  const permissions = useAccessPermissions();
  const tenantAdmins = useQuery({
    queryKey: ["platform", "tenant-admins"],
    queryFn: () => api.platformTenantAdmins(),
  });
  const me = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<string>("tenant_admin");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>("tenant_admin");
  const [error, setError] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<{ id: string; tenant_slug: string; tenant_name: string; email: string; full_name: string } | null>(null);
  const [editEmail, setEditEmail] = useState("");
  const [editName, setEditName] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<{ name: string; label: string | null; is_custom: boolean } | null>(null);
  const [editRoleLabel, setEditRoleLabel] = useState("");
  const [editRolePerms, setEditRolePerms] = useState<string[]>([]);
  const [editRoleError, setEditRoleError] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["access"] });

  const createInvite = useMutation({
    mutationFn: () =>
      api.createAccessInvite({
        email: inviteEmail.trim(),
        full_name: inviteName.trim() || undefined,
        role: inviteRole,
      }),
    onSuccess: (result) => {
      setInviteError(null);
      setInviteLink(`${window.location.origin}/accept-invite?token=${result.data.token}`);
      toast.success("Invite link created. It expires in 72 hours.");
      invalidate();
    },
    onError: (err) => setInviteError(err instanceof ApiError ? err.message : "Unable to create invite"),
  });

  const create = useMutation({
    mutationFn: () =>
      api.createAccessUser({ email: email.trim(), full_name: fullName.trim(), password, roles: [role] }),
    onSuccess: () => {
      setCreateOpen(false);
      setEmail("");
      setFullName("");
      setPassword("");
      setRole("tenant_admin");
      setError(null);
      toast.success("Administrator created.");
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create administrator"),
  });

  const setStatus = useMutation({
    mutationFn: (vars: { id: string; status: string }) => api.setAccessUserStatus(vars.id, vars.status),
    onSuccess: () => {
      toast.success("Account updated.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to update account"),
  });

  const revokeSessions = useMutation({
    mutationFn: (id: string) => api.revokeAccessUserSessions(id),
    onSuccess: () => toast.success("Sessions revoked."),
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to revoke sessions"),
  });

  const grantRole = useMutation({
    mutationFn: (vars: { id: string; role: string }) => api.grantAccessRole(vars.id, vars.role),
    onSuccess: () => {
      toast.success("Role granted.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to grant role"),
  });

  const revokeRole = useMutation({
    mutationFn: (vars: { id: string; role: string }) => api.revokeAccessRole(vars.id, vars.role),
    onSuccess: () => {
      toast.success("Role revoked.");
      invalidate();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to revoke role"),
  });

  const updateAdminMutation = useMutation({
    mutationFn: (vars: { tenant_slug: string; user_id: string; new_email?: string; full_name?: string; new_password?: string }) =>
      api.platformUpdateTenantAdmin(vars),
    onSuccess: () => {
      toast.success("Administrator account updated.");
      setEditTarget(null);
      setEditPassword("");
      setEditError(null);
      void queryClient.invalidateQueries({ queryKey: ["platform", "tenant-admins"] });
    },
    onError: (err) => setEditError(err instanceof ApiError ? err.message : "Unable to update the administrator"),
  });

  const updateRoleMutation = useMutation({
    mutationFn: () => api.updateAccessRole(editRole!.name, { permissions: editRolePerms, label: editRoleLabel.trim() }),
    onSuccess: () => {
      setEditRole(null);
      setEditRolePerms([]);
      setEditRoleLabel("");
      setEditRoleError(null);
      toast.success("Role updated for this workspace.");
      invalidate();
    },
    onError: (err) => setEditRoleError(err instanceof ApiError ? err.message : "Unable to update role"),
  });

  const toggleEditRolePerm = (code: string) => {
    setEditRolePerms((current) => (current.includes(code) ? current.filter((c) => c !== code) : [...current, code]));
  };

  // This page is for administrators only: plain employee accounts that happen
  // to exist in the platform tenant are not platform administrators.
  const rows = (users.data?.data ?? []).filter((row) =>
    row.roles.some((role) => role === "super_admin" || role === "tenant_admin"),
  );
  const roleRows = roles.data?.data ?? [];
  const platformPermissions = (permissions.data?.data ?? []).filter((p) => p.code.startsWith("platform."));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform administration"
        description="Platform administrators, roles and sessions, kept separate from tenant access management."
        actions={
          <>
          <ModalTrigger isOpen={inviteOpen} onOpenChange={setInviteOpen}>
            <Button variant="secondary" size="small" leadingIcon={RiShieldKeyholeLine}>
              Invite administrator
            </Button>
            <Modal size="sm" aria-label="Invite administrator">
              <ModalHeader
                title="Invite administrator"
                description="Creates a one-time link valid for 72 hours. Share it securely. The invitee sets their own password."
              />
              <ModalBody className="flex flex-col gap-4 py-2">
                <Input label="Email" type="email" value={inviteEmail} onChange={setInviteEmail} placeholder="admin@yourcompany.com" />
                <Input label="Full name (optional)" value={inviteName} onChange={setInviteName} />
                <Select label="Role" selectedKey={inviteRole} onSelectionChange={(key) => key && setInviteRole(String(key))}>
                  {ADMIN_ROLES.map((item) => (
                    <SelectItem key={item} id={item}>
                      {roleLabel(item)}
                    </SelectItem>
                  ))}
                </Select>
                {inviteLink && (
                  <div className="flex flex-col gap-2 rounded-xl border border-separator-border bg-background-secondary-default p-3">
                    <p className="break-all text-caption-1-regular text-text-primary" dir="ltr">{inviteLink}</p>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        void navigator.clipboard?.writeText(inviteLink);
                        toast.success("Invite link copied.");
                      }}
                    >
                      Copy link
                    </Button>
                  </div>
                )}
                {inviteError && (
                  <p role="alert" className="text-body-2-medium text-text-error-primary">
                    {inviteError}
                  </p>
                )}
              </ModalBody>
              <ModalFooter>
                <Button
                  variant="primary"
                  disabled={!inviteEmail.trim() || createInvite.isPending}
                  onClick={() => createInvite.mutate()}
                >
                  {createInvite.isPending ? "Creating…" : "Create invite link"}
                </Button>
              </ModalFooter>
            </Modal>
          </ModalTrigger>
          <ModalTrigger isOpen={createOpen} onOpenChange={setCreateOpen}>
            <Button variant="primary" size="small" leadingIcon={RiShieldKeyholeLine}>
              New administrator
            </Button>
            <Modal size="sm" aria-label="Create platform administrator">
              <ModalHeader
                title="New administrator"
                description="They sign in to the platform workspace. Share the temporary password securely; MFA can be enabled by the user."
              />
              <ModalBody className="flex flex-col gap-4 py-2">
                <Input label="Email" value={email} onChange={setEmail} placeholder="admin@yourcompany.com" />
                <Input label="Full name" value={fullName} onChange={setFullName} />
                <Input label="Temporary password" type="password" value={password} onChange={setPassword} hint="Minimum 12 characters." />
                <Select label="Role" selectedKey={role} onSelectionChange={(key) => key && setRole(String(key))}>
                  {ADMIN_ROLES.map((item) => (
                    <SelectItem key={item} id={item}>
                      {roleLabel(item)}
                    </SelectItem>
                  ))}
                </Select>
                {error && (
                  <p role="alert" className="text-body-2-medium text-text-error-primary">
                    {error}
                  </p>
                )}
              </ModalBody>
              <ModalFooter>
                <Button
                  variant="primary"
                  disabled={!email.trim() || !fullName.trim() || password.length < 12 || create.isPending}
                  onClick={() => create.mutate()}
                >
                  {create.isPending ? "Creating…" : "Create administrator"}
                </Button>
              </ModalFooter>
            </Modal>
          </ModalTrigger>
          </>
        }
      />

      <SectionCard title="Administrators" description="Platform workspace accounts with an administrator role.">
        <div className="p-5">
          {users.isLoading ? (
            <Skeleton className="h-32 rounded-2xl" />
          ) : users.isError ? (
            <ErrorState
              message="Unable to load administrators"
              retry={
                <Button variant="secondary" size="small" onClick={() => users.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState icon={RiShieldKeyholeLine} title="No administrators" body="Create the first platform administrator above." />
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => {
                const isMe = me?.userId === row.id;
                const suspended = row.status !== "active";
                return (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-body-2-medium text-text-primary">
                        {row.full_name} {isMe && <span className="text-text-tertiary">(you)</span>}
                      </span>
                      <span className="block truncate text-caption-1-regular text-text-tertiary">
                        {row.email} · MFA {row.mfa_enabled ? "on" : "off"} · {row.roles.join(", ") || "no roles"}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={suspended ? "warning" : "success"}>{suspended ? "Suspended" : "Active"}</StatusBadge>
                      {!row.roles.includes("super_admin") && (
                        <Button variant="secondary" size="xs" disabled={grantRole.isPending} onClick={() => grantRole.mutate({ id: row.id, role: "super_admin" })}>
                          Make super admin
                        </Button>
                      )}
                      {row.roles.includes("super_admin") && !isMe && (
                        <Button
                          variant="danger"
                          size="xs"
                          disabled={revokeRole.isPending}
                          onClick={() => {
                            if (window.confirm(`Remove super admin role from ${row.email ?? "this user"}?`)) {
                              revokeRole.mutate({ id: row.id, role: "super_admin" });
                            }
                          }}
                        >
                          Remove super admin
                        </Button>
                      )}
                      <Button
                        variant="danger"
                        size="xs"
                        disabled={revokeSessions.isPending}
                        onClick={() => {
                          if (window.confirm(`Revoke all sessions for ${row.email ?? "this user"}?`)) {
                            revokeSessions.mutate(row.id);
                          }
                        }}
                      >
                        Revoke sessions
                      </Button>
                      <Button
                        variant={suspended ? "secondary" : "danger"}
                        size="xs"
                        disabled={setStatus.isPending || isMe}
                        onClick={() => {
                          const next = suspended ? "active" : "suspended";
                          if (next === "suspended" && !window.confirm(`Suspend ${row.email ?? "this user"}? They will lose access.`)) return;
                          setStatus.mutate({ id: row.id, status: next });
                        }}
                      >
                        {suspended ? "Reactivate" : "Suspend"}
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="Tenant administrators"
        description="Initial administrators created with each tenant. Their accounts live in each tenant's own database, so manage them from that tenant's Users page in Tenant preview. Passwords can be reset here."
      >
        <div className="p-5">
          {tenantAdmins.isLoading ? (
            <Skeleton className="h-24 rounded-2xl" />
          ) : tenantAdmins.isError ? (
            <ErrorState
              message="Tenant administrators could not be loaded."
              retry={
                <Button variant="secondary" size="small" onClick={() => tenantAdmins.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : (tenantAdmins.data?.data.admins.length ?? 0) === 0 ? (
            <EmptyState icon={RiShieldKeyholeLine} title="No tenant administrators yet" body="Create an organization and its first administrator appears here." />
          ) : (
            <ul className="flex flex-col gap-2">
              {(tenantAdmins.data?.data.admins ?? []).map((admin) => (
                <li key={`${admin.tenant_slug}-${admin.email}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-body-2-medium text-text-primary">
                      {admin.full_name} <span className="text-text-tertiary">· {admin.tenant_name} ({admin.tenant_slug})</span>
                    </span>
                    <span className="block truncate text-caption-1-regular text-text-tertiary">
                      {admin.email} · MFA {admin.mfa_enabled ? "on" : "off"} · {admin.roles.join(", ")}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="ghost"
                      size="xs"
                      leadingIcon={RiEditLine}
                      onClick={() => {
                        setEditTarget(admin);
                        setEditEmail(admin.email);
                        setEditName(admin.full_name);
                        setEditPassword("");
                        setEditError(null);
                      }}
                    >
                      Edit admin
                    </Button>
                    <StatusBadge tone={admin.status === "active" ? "success" : "warning"}>
                      <span className="capitalize">{admin.status}</span>
                    </StatusBadge>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {(tenantAdmins.data?.data.unavailable_tenants ?? 0) > 0 && (
            <p role="alert" className="mt-3 text-caption-1-regular text-text-error-primary">
              {tenantAdmins.data?.data.unavailable_tenants}{" "}
              {tenantAdmins.data?.data.unavailable_tenants === 1 ? "tenant database" : "tenant databases"} could
              not be reached.
            </p>
          )}
        </div>
      </SectionCard>

      <Modal
        size="sm"
        aria-label="Edit tenant administrator"
        isOpen={editTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditTarget(null);
            setEditPassword("");
            setEditError(null);
          }
        }}
      >
        <ModalHeader
          title="Edit administrator"
          description={
            editTarget
              ? `Correct the account details for ${editTarget.tenant_name} (${editTarget.tenant_slug}). A new password signs them out everywhere.`
              : ""
          }
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          <Input label="Email" type="email" value={editEmail} onChange={setEditEmail} />
          <Input label="Full name" value={editName} onChange={setEditName} />
          <Input
            label="New password"
            type="password"
            value={editPassword}
            onChange={setEditPassword}
            hint="Optional. At least 12 characters; leave empty to keep the current password."
          />
          {editError && (
            <p role="alert" className="text-body-2-medium text-text-error-primary">
              {editError}
            </p>
          )}
        </ModalBody>
        <ModalFooter>
          <Button
            variant="primary"
            size="small"
            disabled={
              !editTarget ||
              updateAdminMutation.isPending ||
              (editPassword.length > 0 && editPassword.length < 12) ||
              (editEmail.trim().toLowerCase() === editTarget.email.toLowerCase() &&
                editName.trim() === editTarget.full_name.trim() &&
                editPassword.length === 0)
            }
            onClick={() => {
              if (!editTarget) return;
              const vars: { tenant_slug: string; user_id: string; new_email?: string; full_name?: string; new_password?: string } = {
                tenant_slug: editTarget.tenant_slug,
                user_id: editTarget.id,
              };
              if (editEmail.trim().toLowerCase() !== editTarget.email.toLowerCase()) vars.new_email = editEmail.trim();
              if (editName.trim() !== editTarget.full_name.trim()) vars.full_name = editName.trim();
              if (editPassword.length > 0) vars.new_password = editPassword;
              updateAdminMutation.mutate(vars);
            }}
          >
            {updateAdminMutation.isPending ? "Saving…" : "Save changes"}
          </Button>
        </ModalFooter>
      </Modal>

      <SectionCard title="Roles" description="Built-in platform roles and custom roles for this workspace.">
        <div className="p-5">
          {roles.isLoading ? (
            <Skeleton className="h-24 rounded-2xl" />
          ) : roles.isError ? (
            <ErrorState
              message="Roles could not be loaded."
              retry={
                <Button variant="secondary" size="small" onClick={() => roles.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : roleRows.length === 0 ? (
            <p className="text-body-2-regular text-text-secondary">No roles returned.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {roleRows.map((item) => {
                const allAccess = item.permissions.includes("*");
                const preview = item.permissions.filter((p) => p !== "*").slice(0, 3).join(", ");
                const extra = Math.max(0, item.permissions.filter((p) => p !== "*").length - 3);
                return (
                <li key={item.name} className="flex items-start justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="min-w-0 flex-1">
                    {(() => { const s = roleChipStyle(item.name); return <Chip variant={s.variant} color={s.color}>{item.label?.trim() || item.name}</Chip>; })()}
                    {item.label?.trim() && (
                      <span className="text-caption-1-regular text-text-tertiary"> · code {item.name}</span>
                    )}
                    <span className="block truncate text-caption-1-regular text-text-tertiary" title={item.permissions.join(", ")}>
                      {allAccess
                        ? "All permissions"
                        : item.permissions.length === 0
                          ? "No permissions"
                          : `${item.permissions.length} permission${item.permissions.length === 1 ? "" : "s"}: ${preview}${extra > 0 ? ` +${extra} more` : ""}`}
                    </span>
                  </span>
                  <span className="shrink-0">
                  {item.name === "super_admin" ? (
                    <span className="text-caption-1-regular text-text-tertiary">Protected</span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="xs"
                      leadingIcon={RiEditLine}
                      onClick={() => {
                        setEditRole(item);
                        setEditRoleLabel(item.label ?? "");
                        setEditRolePerms(item.permissions);
                        setEditRoleError(null);
                      }}
                    >
                      Edit
                    </Button>
                  )}
                  </span>
                </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-caption-1-regular text-text-tertiary">
            Platform permissions in catalogue: {platformPermissions.length > 0 ? platformPermissions.map((p) => p.code).join(", ") : "none seeded yet"}
          </p>
        </div>
      </SectionCard>

      <Modal size="lg" isOpen={editRole !== null} onOpenChange={(open) => !open && setEditRole(null)}>
        <ModalHeader
          title={`Edit ${editRole?.label?.trim() || editRole?.name || "role"}`}
          description={
            editRole && !editRole.is_custom
              ? "Built-in role: saving creates a copy for this platform workspace only, with your display name and permissions. Other tenants keep the default. Changes apply at next sign-in."
              : "Update this workspace's display name and permissions. Changes apply at next sign-in."
          }
        />
        <ModalBody className="flex flex-col gap-4 py-2">
          {editRoleError && <p className="text-body-2-regular text-text-error-primary">{editRoleError}</p>}
          <Input
            label="Display name"
            value={editRoleLabel}
            onChange={setEditRoleLabel}
            placeholder={editRole?.name}
            hint={`Shown instead of the code "${editRole?.name ?? ""}". Leave empty to show the code itself; sign-in checks always use the code.`}
          />
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-body-2-medium text-text-primary">Permissions</p>
              <div className="flex gap-2">
                <Button variant="ghost" size="xs" onClick={() => setEditRolePerms((permissions.data?.data ?? []).map((p) => p.code))}>Select all</Button>
                <Button variant="ghost" size="xs" onClick={() => setEditRolePerms([])}>Clear</Button>
              </div>
            </div>
            <div className="grid max-h-72 grid-cols-1 gap-2 overflow-auto rounded-xl border border-separator-border p-3 sm:grid-cols-2">
              {(permissions.data?.data ?? []).map((permission) => (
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
    </div>
  );
}
