"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiLockPasswordLine, RiPaletteLine, RiShieldCheckLine, RiUser3Line } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { humanize } from "@workspace/shared/format";
import { api, ApiError } from "@workspace/api-client/client";
import { useMfaStatus, useSessions } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { LinkButton } from "@/components/link-button";

interface Enrollment {
  secret: string;
  otpauth_url: string;
  recovery_codes: string[];
}

function ProfilePanel() {
  const user = useAuth((state) => state.user);
  const rows = [
    { label: "Full name", value: user?.fullName ?? "-" },
    { label: "Email", value: user?.email ?? "-" },
    { label: "Workspace", value: user?.tenantId ?? "-" },
    { label: "User id", value: user?.userId ?? "-" },
  ];
  return (
    <SectionCard title="Profile" description="Your signed-in identity. Managed by your organization administrator.">
      <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.label} className="flex flex-col gap-1">
            <p className="text-caption-1-regular text-text-tertiary">{row.label}</p>
            <p className="truncate text-body-2-medium text-text-primary" dir="auto">
              {row.value}
            </p>
          </div>
        ))}
        <div className="flex flex-col gap-2 sm:col-span-2">
          <p className="text-caption-1-regular text-text-tertiary">Roles</p>
          <div className="flex flex-wrap gap-1">
            {(user?.roles ?? []).length === 0 ? (
              <span className="text-text-tertiary">-</span>
            ) : (
              user?.roles.map((role) => (
                <StatusBadge key={role} tone="neutral">
                  {humanize(role)}
                </StatusBadge>
              ))
            )}
          </div>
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
  const [error, setError] = useState<string | null>(null);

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
    mutationFn: () => api.disableMfa(password),
    onSuccess: () => {
      setPassword("");
      setError(null);
      refresh();
    },
    onError: (err) =>
      setError(err instanceof ApiError ? (err.status === 401 ? "Password is incorrect." : err.message) : "Unable to disable"),
  });

  const enabled = status.data?.data.enabled ?? false;

  return (
    <SectionCard
      title="Multi-factor authentication"
      description="A time-based code from an authenticator app, plus one-time recovery codes."
      action={
        status.isLoading ? undefined : enabled ? (
          <Chip variant="subtle" color="lime">Enabled</Chip>
        ) : (
          <Chip variant="subtle" color="neutral">Not enabled</Chip>
        )
      }
    >
      <div className="flex flex-col gap-5 p-5">
        {status.isLoading ? (
          <Skeleton shape="text" className="w-2/3" />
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
                <ModalHeader title="Disable MFA" description="Confirm with your password." />
                <ModalBody className="py-2">
                  <Input
                    label="Password"
                    type="password"
                    value={password}
                    onChange={setPassword}
                    autoComplete="current-password"
                  />
                  {error && <p role="alert" className="mt-2 text-body-2-medium text-text-error-primary">{error}</p>}
                </ModalBody>
                <ModalFooter>
                  <Button variant="danger" disabled={!password || disable.isPending} onClick={() => disable.mutate()}>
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
                <p className="text-body-2-semibold text-text-primary">1. Add to your authenticator</p>
                <p className="mt-1 text-caption-1-regular text-text-tertiary">
                  Enter this secret manually (spaces don&apos;t matter):
                </p>
                <code className="mt-2 block break-all rounded-lg bg-background-secondary-default px-3 py-2 font-mono text-body-2-medium text-text-primary">
                  {enrollment.secret}
                </code>
                <p className="mt-2 break-all text-caption-1-regular text-text-tertiary">
                  {enrollment.otpauth_url}
                </p>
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
        ) : rows.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">No sessions recorded yet.</p>
        ) : (
          <ul className="divide-y divide-separator-border rounded-xl border border-border-button-default">
            {rows.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <StatusBadge tone={session.revoked_at ? "neutral" : "success"}>
                  {session.revoked_at ? "revoked" : "active"}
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
                    variant="ghost"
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
  return (
    <SectionCard title="Appearance" description="Theme tokens, typography and component previews.">
      <div className="flex flex-col gap-4 p-5">
        <p className="max-w-xl text-body-2-regular text-text-secondary">
          The theme designer edits the workspace colour tokens, typography and component gallery.
          Changes apply to this workspace.
        </p>
        <LinkButton href="/theme" variant="secondary" size="small" leadingIcon={RiPaletteLine}>
          Open theme designer
        </LinkButton>
      </div>
    </SectionCard>
  );
}

export function SettingsView() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings" description="Your profile, sign-in security and appearance." />
      <Tabs aria-label="Settings sections">
        <TabList>
          <Tab id="profile">Profile</Tab>
          <Tab id="security">Security</Tab>
          <Tab id="sessions">Sessions</Tab>
          <Tab id="appearance">Appearance</Tab>
        </TabList>
        <TabPanel id="profile" className="mt-4">
          <ProfilePanel />
        </TabPanel>
        <TabPanel id="security" className="mt-4">
          <SecurityPanel />
        </TabPanel>
        <TabPanel id="sessions" className="mt-4">
          <SessionsPanel />
        </TabPanel>
        <TabPanel id="appearance" className="mt-4">
          <AppearancePanel />
        </TabPanel>
      </Tabs>
    </div>
  );
}
