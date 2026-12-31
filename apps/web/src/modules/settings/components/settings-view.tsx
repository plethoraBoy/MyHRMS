"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "react-qr-code";
import { RiCheckLine, RiClipboardLine, RiComputerLine, RiLockPasswordLine, RiPaletteLine, RiShieldCheckLine, RiUser3Line } from "@/lib/icons";

import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { formatDate, humanize, initials } from "@workspace/shared/format";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { api, ApiError } from "@workspace/api-client/client";
import { useDesignations, useLocations, useMfaStatus, useSessions, useTenantSettings } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { LinkButton } from "@/components/link-button";
import { isPlatformWorkspace } from "@/lib/navigation/items";
import { NotificationsPanel } from "./notifications-panel";

function useMeProfile() {
  const query = useQuery({ queryKey: ["auth", "me"], queryFn: () => api.me() });
  return { ...query, profile: query.data?.data };
}

const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "tr", label: "Türkçe" },
  { id: "de", label: "Deutsch" },
  { id: "ar", label: "العربية" },
  { id: "ur", label: "اردو" },
  { id: "fr", label: "Français" },
  { id: "es", label: "Español" },
  { id: "hi", label: "हिन्दी" },
];

const TIMEZONES: string[] =
  typeof Intl !== "undefined" && "supportedValuesOf" in Intl
    ? (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf("timeZone")
    : ["UTC"];

interface Enrollment {
  secret: string;
  otpauth_url: string;
  recovery_codes: string[];
}

function AccountPanel() {
  const user = useAuth((state) => state.user);
  const setSession = useAuth((state) => state.setSession);
  const queryClient = useQueryClient();
  const { profile, isLoading, isError, refetch } = useMeProfile();
  const [form, setForm] = useState<{ fullName: string; jobTitle: string; language: string; timezone: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (form === null && profile) {
      setForm({
        fullName: profile.full_name,
        jobTitle: profile.job_title ?? "",
        language: profile.language || "en",
        timezone: profile.timezone || "UTC",
      });
    }
  }, [form, profile]);

  const save = useMutation({
    mutationFn: () =>
      api.updateMe({
        full_name: form?.fullName.trim(),
        job_title: form?.jobTitle.trim(),
        language: form?.language,
        timezone: form?.timezone,
      }),
    onSuccess: ({ data }) => {
      setError(null);
      const next = data;
      if (user) {
        setSession(useAuth.getState().accessToken ?? "", useAuth.getState().refreshToken ?? "", {
          ...user,
          fullName: next.full_name,
          email: next.email,
          jobTitle: next.job_title ?? undefined,
          language: next.language ?? undefined,
          timezone: next.timezone ?? undefined,
          passwordChangedAt: next.password_changed_at,
        });
      }
      toast.success("Profile saved.");
      void queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save profile"),
  });

  const timezones = form && !TIMEZONES.includes(form.timezone) ? [form.timezone, ...TIMEZONES] : TIMEZONES;
  const languages = form && !LANGUAGES.some((l) => l.id === form.language) ? [{ id: form.language, label: form.language }, ...LANGUAGES] : LANGUAGES;

  return (
    <SectionCard title="Profile" description="Your photo, name and email, as your teammates see them.">
      {isError ? (
        <ErrorState
          message="Your profile could not be loaded."
          retry={
            <Button variant="secondary" size="small" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      ) : isLoading || !form ? (
        <div className="p-5">
          <Skeleton shape="text" className="w-1/2" />
        </div>
      ) : (
        <div className="flex flex-col gap-5 p-5">
          <div className="flex items-center gap-4">
            <Avatar size="lg" initials={initials(form.fullName || user?.fullName || "?")} color="blue" />
            <div className="min-w-0">
              <p className="truncate text-body-2-medium text-text-primary" dir="auto">
                {form.fullName || "-"}
              </p>
              <p className="truncate text-caption-1-regular text-text-tertiary" dir="ltr">
                {profile?.email ?? user?.email ?? "-"}
              </p>
              {/* shortcut: no photo storage endpoint yet, initials avatar only. */}
              <p className="text-caption-1-regular text-text-tertiary">Photo upload is not available yet.</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Full name" value={form.fullName} onChange={(value) => setForm({ ...form, fullName: value })} />
            <Input label="Email" value={profile?.email ?? user?.email ?? ""} isDisabled hint="Sign-in links and notifications go here. Managed by your administrator." inputDir="ltr" />
            <Input
              label="Job title"
              value={form.jobTitle}
              onChange={(value) => setForm({ ...form, jobTitle: value })}
              hint="Shown on your profile and in mentions."
            />
            <div className="flex flex-col gap-1">
              <Select label="Language" selectedKey={form.language} onSelectionChange={(key) => setForm({ ...form, language: String(key ?? "en") })}>
                {languages.map((l) => (
                  <SelectItem key={l.id} id={l.id}>
                    {l.label}
                  </SelectItem>
                ))}
              </Select>
              <p className="text-caption-1-regular text-text-tertiary">For menus, emails and dates.</p>
            </div>
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Select label="Time zone" selectedKey={form.timezone} onSelectionChange={(key) => setForm({ ...form, timezone: String(key ?? "UTC") })}>
                {timezones.map((tz) => (
                  <SelectItem key={tz} id={tz}>
                    {tz.replace(/_/g, " ")}
                  </SelectItem>
                ))}
              </Select>
              <p className="text-caption-1-regular text-text-tertiary">Due dates and reminders follow it.</p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-caption-1-regular text-text-tertiary">Roles</p>
            <div className="flex flex-wrap gap-1">
              {(profile?.roles ?? user?.roles ?? []).length === 0 ? (
                <span className="text-text-tertiary">-</span>
              ) : (
                (profile?.roles ?? user?.roles ?? []).map((role) => (
                  <StatusBadge key={role} tone="neutral">
                    {humanize(role)}
                  </StatusBadge>
                ))
              )}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-body-2-medium text-text-error-primary">
              {error}
            </p>
          )}
          <div>
            <Button
              variant="primary"
              size="small"
              disabled={!form.fullName.trim() || save.isPending}
              onClick={() => save.mutate()}
            >
              {save.isPending ? "Saving…" : "Save profile"}
            </Button>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

function PasswordPanel() {
  const queryClient = useQueryClient();
  const { profile } = useMeProfile();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
      setError(null);
      toast.success("Password changed. Other sessions were signed out.");
      void queryClient.invalidateQueries({ queryKey: ["auth", "me"] });
      void queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
    },
    onError: (err) =>
      setError(
        err instanceof ApiError
          ? err.status === 401
            ? "Current password is incorrect."
            : err.message
          : "Unable to change password",
      ),
  });

  const mismatch = confirm.length > 0 && confirm !== next;
  return (
    <SectionCard
      title="Password"
      description="Used with your email to sign in. Change it if you think someone else knows it."
      action={
        profile?.password_changed_at ? (
          <Chip variant="subtle" color="neutral">
            Last changed {formatDate(profile.password_changed_at)}
          </Chip>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label="Current password" type="password" value={current} onChange={setCurrent} autoComplete="current-password" />
          <Input label="New password" type="password" value={next} onChange={setNext} autoComplete="new-password" hint="At least 12 characters." />
          <Input label="Confirm new password" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </div>
        {mismatch && <p className="text-body-2-medium text-text-error-primary">New passwords do not match.</p>}
        {error && (
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            {error}
          </p>
        )}
        <div>
          <Button
            variant="primary"
            size="small"
            disabled={!current || next.length < 12 || mismatch || change.isPending}
            onClick={() => change.mutate()}
          >
            {change.isPending ? "Changing…" : "Change password"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

function SecurityPanel() {
  const queryClient = useQueryClient();
  const status = useMfaStatus();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disableMethod, setDisableMethod] = useState<"password" | "code">("password");
  const [error, setError] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  const copySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret.replace(/\s+/g, ""));
      setSecretCopied(true);
      window.setTimeout(() => setSecretCopied(false), 1500);
    } catch {
      setSecretCopied(false);
    }
  };

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["mfa-status"] });
  };

  const enroll = useMutation({
    mutationFn: () => api.enrollMfa(),
    onSuccess: ({ data }) => {
      setEnrollment(data);
      setError(null);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to start enrollment"),
  });

  const activate = useMutation({
    mutationFn: () => api.activateMfa(code.trim()),
    onSuccess: () => {
      setEnrollment(null);
      setCode("");
      setError(null);
      refresh();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? (err.status === 401 ? "That code is not valid." : err.message) : "Unable to verify"),
  });

  const disable = useMutation({
    mutationFn: () =>
      api.disableMfa(
        disableMethod === "password"
          ? { password }
          : { code: disableCode.trim() },
      ),
    onSuccess: () => {
      setPassword("");
      setDisableCode("");
      setDisableMethod("password");
      setError(null);
      refresh();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError
          ? err.status === 401
            ? disableMethod === "password"
              ? "Password is incorrect."
              : "That code is not valid."
            : err.message
          : "Unable to disable",
      ),
  });

  const disableCodeReady = /^\d{6}$/.test(disableCode.trim());
  const disableReady = disableMethod === "password" ? password.length > 0 : disableCodeReady;
  const enabled = status.data?.data.enabled ?? false;

  return (
    <SectionCard
      title="Multi-factor authentication"
      description="A time-based code from an authenticator app, plus one-time recovery codes."
      action={
        status.isLoading || status.isError ? undefined : enabled ? (
          <Chip variant="subtle" color="lime">Enabled</Chip>
        ) : (
          <Chip variant="subtle" color="neutral">Not enabled</Chip>
        )
      }
    >
      <div className="flex flex-col gap-5 p-5">
        {status.isLoading ? (
          <Skeleton shape="text" className="w-2/3" />
        ) : status.isError ? (
          <ErrorState
            message="Multi-factor status could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => void status.refetch()}>
                Try again
              </Button>
            }
          />
        ) : enabled ? (
          <>
            <p className="text-body-2-regular text-text-secondary">
              New sign-ins require your authenticator code after your password. Recovery codes
              can be used once if you lose the device.
            </p>
            <ModalTrigger>
              <Button variant="danger" size="small" leadingIcon={RiLockPasswordLine}>
                Disable MFA
              </Button>
              <Modal size="sm" aria-label="Disable MFA">
                <ModalHeader
                  title="Disable MFA"
                  description="Confirm with your password or a current authenticator code."
                />
                <ModalBody className="py-2">
                  <div className="flex flex-col gap-3">
                    {disableMethod === "password" ? (
                      <Input
                        label="Password"
                        type="password"
                        value={password}
                        onChange={setPassword}
                        autoComplete="current-password"
                      />
                    ) : (
                      <Input
                        label="Authenticator code"
                        value={disableCode}
                        onChange={setDisableCode}
                        inputMode="numeric"
                        placeholder="123456"
                        autoComplete="one-time-code"
                        hint="Enter the 6-digit code from Microsoft Authenticator (or your authenticator app)."
                      />
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="self-start px-1"
                      onClick={() => {
                        setDisableMethod((method) => (method === "password" ? "code" : "password"));
                        setError(null);
                      }}
                    >
                      {disableMethod === "password"
                        ? "Use an authenticator code instead"
                        : "Use password instead"}
                    </Button>
                    {error && (
                      <p role="alert" className="text-body-2-medium text-text-error-primary">
                        {error}
                      </p>
                    )}
                  </div>
                </ModalBody>
                <ModalFooter>
                  <Button
                    variant="danger"
                    disabled={!disableReady || disable.isPending}
                    onClick={() => disable.mutate()}
                  >
                    {disable.isPending ? "Disabling..." : "Disable MFA"}
                  </Button>
                </ModalFooter>
              </Modal>
            </ModalTrigger>
          </>
        ) : enrollment ? (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-separator-border p-4">
                <p className="text-body-2-semibold text-text-primary">1. Scan with your authenticator</p>
                {/* A QR code needs a light quiet zone in both themes to stay scannable. */}
                <div className="mt-3 flex justify-center rounded-xl bg-text-white p-3">
                  <QRCode value={enrollment.otpauth_url} size={148} aria-label="Authenticator setup QR code" />
                </div>
                <p className="mt-3 text-caption-1-regular text-text-tertiary">
                  Can&apos;t scan? Enter this secret manually (spaces don&apos;t matter):
                </p>
                <div className="mt-2 flex items-start gap-2 rounded-lg bg-background-secondary-default px-3 py-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-body-2-medium text-text-primary">
                    {enrollment.secret}
                  </code>
                  <TooltipTrigger delay={0} closeDelay={0}>
                    <Button
                      aria-label={secretCopied ? "Copied" : "Copy secret"}
                      variant="ghost"
                      size="xs"
                      iconOnly
                      leadingIcon={secretCopied ? RiCheckLine : RiClipboardLine}
                      onClick={() => void copySecret(enrollment.secret)}
                    />
                    <Tooltip>{secretCopied ? "Copied" : "Copy secret"}</Tooltip>
                  </TooltipTrigger>
                </div>
              </div>
              <div className="rounded-2xl border border-separator-border p-4">
                <p className="text-body-2-semibold text-text-primary">2. Save your recovery codes</p>
                <p className="mt-1 text-caption-1-regular text-text-tertiary">
                  Shown once. Each code works a single time.
                </p>
                <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-body-2-regular text-text-primary">
                  {enrollment.recovery_codes.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Input
                label="3. Enter the current code"
                value={code}
                onChange={setCode}
                inputMode="numeric"
                placeholder="123456"
                className="sm:w-64"
              />
              <Button
                variant="primary"
                size="small"
                disabled={code.trim().length < 6 || activate.isPending}
                onClick={() => activate.mutate()}
              >
                {activate.isPending ? "Verifying..." : "Verify and enable"}
              </Button>
            </div>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </>
        ) : (
          <>
            <p className="max-w-xl text-body-2-regular text-text-secondary">
              Protect your account with a one-time code in addition to your password. You will
              get recovery codes to store somewhere safe.
            </p>
            <Button
              variant="primary"
              size="small"
              leadingIcon={RiShieldCheckLine}
              disabled={enroll.isPending}
              onClick={() => enroll.mutate()}
            >
              {enroll.isPending ? "Preparing..." : "Enable MFA"}
            </Button>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
          </>
        )}
      </div>
    </SectionCard>
  );
}

function SessionsPanel() {
  const queryClient = useQueryClient();
  const sessions = useSessions();
  const [error, setError] = useState<string | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSession(id),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to revoke session"),
  });
  const rows = sessions.data?.data ?? [];

  return (
    <SectionCard
      title="Sessions"
      description="Refresh-token sessions for your account. Revoke any you no longer use."
    >
      <div className="flex flex-col gap-3 p-5">
        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        {sessions.isLoading ? (
          <Skeleton shape="text" className="w-2/3" />
        ) : sessions.isError ? (
          <ErrorState
            message="Sessions could not be loaded."
            retry={
              <Button variant="secondary" size="small" onClick={() => sessions.refetch()}>
                Try again
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={RiComputerLine}
            title="No sessions recorded"
            body="Sign in from another device and its session will appear here."
          />
        ) : (
          <ul className="divide-y divide-separator-border rounded-xl border border-border-button-default">
            {rows.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <StatusBadge tone={session.revoked_at ? "neutral" : "success"}>
                  {session.revoked_at ? "Revoked" : "Active"}
                </StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className="text-body-2-medium text-text-primary">
                    Created {new Date(session.created_at).toLocaleString()}
                  </p>
                  <p className="text-caption-1-regular text-text-tertiary">
                    Expires {new Date(session.expires_at).toLocaleString()}
                  </p>
                </div>
                {!session.revoked_at && (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(session.id)}
                  >
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="text-caption-1-regular text-text-tertiary">
          Revoking ends the ability to renew that session; an already-issued access token expires
          within 15 minutes.
        </p>
      </div>
    </SectionCard>
  );
}

function AppearancePanel() {
  const user = useAuth((state) => state.user);
  // The theme designer is a platform-workspace tool (route-guarded in the
  // layout); tenant users would just bounce home, so don't offer it to them.
  if (!isPlatformWorkspace(user?.tenantSlug)) return null;
  return (
    <SectionCard title="Appearance" description="Theme tokens, typography and component previews.">
      <div className="flex flex-col gap-4 p-5">
        <p className="max-w-xl text-body-2-regular text-text-secondary">
          The theme designer edits the workspace colour tokens, typography and component gallery.
          Changes preview in this browser only and do not alter tenant workspaces.
        </p>
        <LinkButton href="/theme" variant="secondary" size="small" leadingIcon={RiPaletteLine}>
          Open theme designer
        </LinkButton>
      </div>
    </SectionCard>
  );
}

function IpAllowlistPanel() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.organizationManage) || permissions.includes("*");
  const queryClient = useQueryClient();
  const settings = useTenantSettings();
  const current = settings.data?.data?.["security.ip_allowlist"] ?? "";
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draft = value ?? current;

  const save = useMutation({
    mutationFn: (next: string) => api.putTenantSettings({ "security.ip_allowlist": next }),
    onSuccess: () => {
      setError(null);
      setValue(null);
      toast.success("IP allowlist saved.");
      void queryClient.invalidateQueries({ queryKey: ["tenant", "settings"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save the IP allowlist"),
  });

  if (!canManage) return null;

  return (
    <SectionCard
      title="IP allowlist"
      description="Restrict sign-in to your office or VPN addresses. Applies to password and single sign-on."
    >
      <div className="flex flex-col gap-4 p-5">
        <Input
          label="Allowed addresses"
          value={draft}
          onChange={setValue}
          placeholder="203.0.113.10, 10.0.0.0/8"
          hint="Comma-separated IP addresses or CIDR ranges (IPv4 or IPv6). Leave empty to allow every address."
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="small"
            disabled={draft.trim() === current.trim() || save.isPending}
            onClick={() => save.mutate(draft.trim())}
          >
            {save.isPending ? "Saving…" : "Save allowlist"}
          </Button>
          {current.trim() !== "" && (
            <Button
              variant="danger"
              size="small"
              disabled={save.isPending}
              onClick={() => {
                if (window.confirm("Remove IP allowlist restriction? This allows sign-in from any address.")) save.mutate("");
              }}
            >
              Remove restriction
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            {error}
          </p>
        )}
      </div>
    </SectionCard>
  );
}

function BrandingPanel() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.organizationManage) || permissions.includes("*");
  const queryClient = useQueryClient();
  const settings = useTenantSettings();
  const values = settings.data?.data ?? {};

  // Drafts start null and fall back to the saved values, so opening the
  // panel never presents blanks that a stray Save would persist over real
  // branding (same pattern as IpAllowlistPanel above).
  const [primaryColor, setPrimaryColor] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const colorDraft = primaryColor ?? values["brand.primary_color"] ?? "";
  const nameDraft = displayName ?? values["brand.display_name"] ?? "";
  const logoDraft = logoUrl ?? values["brand.logo_url"] ?? "";
  const colorValid =
    colorDraft.trim() === "" || /^#[0-9a-fA-F]{6}$/.test(colorDraft.trim());
  const unchanged =
    colorDraft.trim() === (values["brand.primary_color"] ?? "") &&
    nameDraft.trim() === (values["brand.display_name"] ?? "") &&
    logoDraft.trim() === (values["brand.logo_url"] ?? "");

  const save = useMutation({
    mutationFn: () =>
      api.putTenantSettings({
        "brand.primary_color": colorDraft.trim(),
        "brand.display_name": nameDraft.trim(),
        "brand.logo_url": logoDraft.trim(),
      }),
    onSuccess: () => {
      setError(null);
      setPrimaryColor(null);
      setDisplayName(null);
      setLogoUrl(null);
      toast.success("Branding saved. Reload to see the accent colour applied.");
      void queryClient.invalidateQueries({ queryKey: ["tenant", "settings"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to save branding"),
  });

  if (!canManage) {
    return (
      <SectionCard title="Branding" description="Workspace branding is managed by organization administrators.">
        <p className="p-5 text-body-2-regular text-text-secondary">
          Primary colour: {values["brand.primary_color"] || "platform default"}
          {values["brand.display_name"] ? ` · ${values["brand.display_name"]}` : ""}
        </p>
      </SectionCard>
    );
  }

  return (
    <SectionCard title="Branding" description="Tenant-specific branding. The primary colour retints accent buttons after reload.">
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center gap-2 text-body-2-regular text-text-secondary">
          <span>Current</span>
          <Chip variant="caption" color="neutral">
            {values["brand.primary_color"] || "Platform default colour"}
          </Chip>
          {values["brand.display_name"] && (
            <Chip variant="caption" color="neutral">{values["brand.display_name"]}</Chip>
          )}
        </div>
        {settings.isError && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-body-2-medium text-text-error-primary">
              Unable to load current branding.
            </p>
            <Button variant="secondary" size="small" onClick={() => void settings.refetch()}>
              Retry
            </Button>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-3">
          <Input label="Primary colour (hex)" value={colorDraft} onChange={setPrimaryColor} placeholder="#2563eb" />
          <Input label="Display name" value={nameDraft} onChange={setDisplayName} placeholder="ABC Company" />
          <Input label="Logo URL" value={logoDraft} onChange={setLogoUrl} placeholder="https://…/logo.svg" />
        </div>
        {!colorValid && (
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            Enter a 6-digit hex colour such as #2563eb, or leave empty for the platform default.
          </p>
        )}
        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        <div>
          <Button
            variant="primary"
            size="small"
            disabled={save.isPending || unchanged || !colorValid || settings.isError}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving…" : "Save branding"}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

function LocationsPanel() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.organizationManage) || permissions.includes("*");
  const queryClient = useQueryClient();
  const locations = useLocations();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [timezone, setTimezone] = useState("");
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["organization", "locations"] });
  const create = useMutation({
    mutationFn: () =>
      api.createLocation({
        name: name.trim(),
        code: code.trim(),
        city: city.trim() || undefined,
        country_code: country.trim() ? country.trim().toUpperCase() : null,
        timezone: timezone.trim() || undefined,
      }),
    onSuccess: () => {
      setError(null);
      setName(""); setCode(""); setCity(""); setCountry(""); setTimezone("");
      toast.success("Location created.");
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create location"),
  });
  const deactivate = useMutation({
    mutationFn: (id: string) => api.deleteLocation(id),
    onSuccess: () => { toast.success("Location deactivated."); invalidate(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to deactivate location"),
  });

  const rows = locations.data?.data ?? [];
  return (
    <SectionCard title="Locations" description="Office locations used by workspaces, calendars and future assignment fields.">
      <div className="flex flex-col gap-4 p-5">
        {locations.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-body-2-medium text-text-error-primary">Unable to load locations.</p>
            <Button variant="secondary" size="small" onClick={() => void locations.refetch()}>Retry</Button>
          </div>
        ) : locations.isPending ? (
          <Skeleton shape="text" className="w-2/3" />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No locations yet.</p>
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-body-2-medium text-text-primary">{row.name} · {row.code}</span>
                  <span className="block text-caption-1-regular text-text-tertiary">
                    {[row.city, row.country_code, row.timezone].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {canManage && (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={deactivate.isPending}
                    onClick={() => {
                      if (window.confirm(`Deactivate location "${row.name}"?`)) deactivate.mutate(row.id);
                    }}
                  >
                    Deactivate
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <Input label="Name" value={name} onChange={setName} placeholder="Head office" />
              <Input label="Code" value={code} onChange={setCode} placeholder="HQ-01" />
              <Input label="City" value={city} onChange={setCity} placeholder="Bengaluru" />
              <Input label="Country code" value={country} onChange={setCountry} placeholder="IN" />
              <Input label="Timezone" value={timezone} onChange={setTimezone} placeholder="Asia/Kolkata" />
            </div>
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
            <div>
              <Button
                variant="primary"
                size="small"
                disabled={name.trim() === "" || code.trim() === "" || create.isPending}
                onClick={() => create.mutate()}
              >
                {create.isPending ? "Creating…" : "Add location"}
              </Button>
            </div>
          </>
        )}
      </div>
    </SectionCard>
  );
}

function DesignationsPanel() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.organizationManage) || permissions.includes("*");
  const queryClient = useQueryClient();
  const designations = useDesignations();
  const [name, setName] = useState("");
  const [level, setLevel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["organization", "designations"] });
  const create = useMutation({
    mutationFn: () =>
      api.createDesignation({
        name: name.trim(),
        level: level.trim() === "" ? null : Number(level),
      }),
    onSuccess: () => {
      setError(null);
      setName(""); setLevel("");
      toast.success("Designation created.");
      invalidate();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create designation"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteDesignation(id),
    onSuccess: () => { toast.success("Designation deleted."); invalidate(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to delete designation"),
  });

  const levelValid = level.trim() === "" || (Number.isInteger(Number(level)) && Number(level) >= 0);
  const rows = designations.data?.data ?? [];
  return (
    <SectionCard title="Designations" description="Job titles and levels used across the organization.">
      <div className="flex flex-col gap-4 p-5">
        {designations.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-body-2-medium text-text-error-primary">Unable to load designations.</p>
            <Button variant="secondary" size="small" onClick={() => void designations.refetch()}>Retry</Button>
          </div>
        ) : designations.isPending ? (
          <Skeleton shape="text" className="w-2/3" />
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No designations yet.</p>
        ) : (
          <ul className="divide-y divide-separator-border">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1 text-body-2-medium text-text-primary">
                  {row.name}
                  {row.level != null && <span className="text-text-tertiary"> · Level {row.level}</span>}
                </span>
                {canManage && (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete designation "${row.name}"?`)) remove.mutate(row.id);
                    }}
                  >
                    Delete
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <>
            <div className="grid gap-3 md:grid-cols-2">
              <Input label="Name" value={name} onChange={setName} placeholder="Senior Engineer" />
              <Input label="Level (optional)" value={level} onChange={setLevel} placeholder="4" />
            </div>
            {!levelValid && (
              <p role="alert" className="text-body-2-medium text-text-error-primary">
                Level must be a whole number of 0 or more.
              </p>
            )}
            {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
            <div>
              <Button
                variant="primary"
                size="small"
                disabled={name.trim() === "" || !levelValid || create.isPending}
                onClick={() => create.mutate()}
              >
                {create.isPending ? "Creating…" : "Add designation"}
              </Button>
            </div>
          </>
        )}
      </div>
    </SectionCard>
  );
}

export function SettingsView() {
  const user = useAuth((state) => state.user);
  const platform = isPlatformWorkspace(user?.tenantSlug);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings" description="Your account, sign-in security, notifications and appearance." />
      <Tabs aria-label="Settings sections">
        <TabList>
          <Tab id="account">Account</Tab>
          <Tab id="security">Security</Tab>
          <Tab id="sessions">Sessions</Tab>
          <Tab id="notifications">Notifications</Tab>
          <Tab id="appearance">Appearance</Tab>
          <Tab id="branding">Branding</Tab>
          {!platform && <Tab id="organization">Organization</Tab>}
        </TabList>
        <TabPanel id="account">
          <AccountPanel />
        </TabPanel>
        <TabPanel id="security">
          <div className="flex flex-col gap-4">
            <PasswordPanel />
            <SecurityPanel />
            <IpAllowlistPanel />
          </div>
        </TabPanel>
        <TabPanel id="sessions">
          <SessionsPanel />
        </TabPanel>
        <TabPanel id="notifications">
          <NotificationsPanel />
        </TabPanel>
        <TabPanel id="appearance">
          <AppearancePanel />
        </TabPanel>
        <TabPanel id="branding">
          <BrandingPanel />
        </TabPanel>
        {!platform && (
          <TabPanel id="organization">
            <div className="flex flex-col gap-4">
              <LocationsPanel />
              <DesignationsPanel />
            </div>
          </TabPanel>
        )}
      </Tabs>
    </div>
  );
}
