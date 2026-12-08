"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiLockPasswordLine, RiShieldCheckLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { api, ApiError } from "@workspace/api-client/client";
import { useMfaStatus } from "@workspace/api-client/hooks";

interface Enrollment {
  secret: string;
  otpauth_url: string;
  recovery_codes: string[];
}

export function SecurityView() {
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
    <div className="flex flex-col gap-6">
      <PageHeader title="Security" description="Sign-in protections for your account." />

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
                    <Button
                      variant="danger"
                      disabled={!password || disable.isPending}
                      onClick={() => disable.mutate()}
                    >
                      {disable.isPending ? "Disabling…" : "Disable MFA"}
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
                    Enter this secret manually (spaces don't matter):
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
                  {activate.isPending ? "Verifying…" : "Verify and enable"}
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
                {enroll.isPending ? "Preparing…" : "Enable MFA"}
              </Button>
              {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
            </>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
