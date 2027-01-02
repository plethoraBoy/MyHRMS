"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import QRCode from "react-qr-code";
import { RiShieldCheckLine } from "@/lib/icons";
import { ThemeToggle } from "@/components/theme-toggle";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { FormField } from "@workspace/ui/components/patterns/form-field";
import { api, ApiError, isMfaSetupRequired } from "@workspace/api-client/client";

import { useAuth } from "@/stores/auth-store";
import { apiBaseUrl } from "@/lib/api-base";
import { ssoEntryState } from "@/modules/auth/lib/sso-entry";

const schema = z.object({
  tenant_slug: z.string().trim().min(1, "Workspace is required"),
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
  totp_code: z.string().optional(),
});

type FormValues = z.infer<typeof schema>;

export interface LoginViewProps {
  /** Pre-filled workspace. Platform staff sign in with the reserved "platform" workspace. */
  defaultWorkspace?: string;
  /** Where to go after a successful sign-in. */
  redirectTo?: string;
  /** Platform variant swaps the copy and cross-links to the tenant sign-in. */
  variant?: "tenant" | "platform";
}

type MfaEnrollment = { secret: string; otpauth_url: string; recovery_codes: string[] };

export function LoginView({
  defaultWorkspace = "",
  redirectTo = "/",
  variant = "tenant",
}: LoginViewProps = {}) {
  const router = useRouter();
  const setSession = useAuth((state) => state.setSession);
  const token = useAuth((state) => state.accessToken);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [setupToken, setSetupToken] = useState<string | null>(null);
  const [setupEmail, setSetupEmail] = useState<string | null>(null);
  const [setupEnrollment, setSetupEnrollment] = useState<MfaEnrollment | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupDone, setSetupDone] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  useEffect(() => {
    if (token) router.replace(redirectTo);
  }, [token, router, redirectTo]);

  // Step 2: move focus to the code box as soon as it appears so pressing
  // Enter / typing does not re-submit the still-focused password field empty.
  useEffect(() => {
    if (!mfaRequired) return;
    const t = window.setTimeout(() => {
      document.querySelector<HTMLInputElement>('input[name="totp_code"]')?.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, [mfaRequired]);

  const {
    control,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
    setError,
    setValue,
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { tenant_slug: defaultWorkspace, email: "", password: "", totp_code: "" },
  });
  const [sso, setSso] = useState<{ enabled: boolean; display_name: string } | null>(null);
  const workspace = watch("tenant_slug");
  const ssoEntry = ssoEntryState(sso?.enabled ?? false, variant, workspace);

  useEffect(() => {
    api
      .ssoConfig()
      .then(({ data }) => setSso(data))
      .catch(() => setSso(null));
  }, []);

  const startSso = () => {
    const base = apiBaseUrl();
    const params = new URLSearchParams({ tenant_slug: workspace.trim(), return_to: redirectTo });
    // Full browser navigation to the backend SSO endpoint (external to the Next.js app).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- absolute backend URL
    window.location.href = `${base}/api/v1/auth/sso/start?${params.toString()}`;
  };

  const resetSetup = () => {
    setSetupToken(null);
    setSetupEmail(null);
    setSetupEnrollment(null);
    setSetupCode("");
    setSetupBusy(false);
    setSetupDone(false);
    setSetupError(null);
    setMfaRequired(false);
    setValue("password", "");
    setValue("totp_code", "");
  };

  const beginMfaSetup = async () => {
    if (!setupToken) return;
    setSetupBusy(true);
    setSetupError(null);
    try {
      const { data } = await api.enrollMfa(setupToken);
      setSetupEnrollment(data);
    } catch (err) {
      setSetupError(err instanceof ApiError ? err.message : "Unable to start MFA setup.");
    } finally {
      setSetupBusy(false);
    }
  };

  const confirmMfaSetup = async () => {
    if (!setupToken) return;
    const code = setupCode.trim();
    if (code.length < 6) {
      setSetupError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setSetupBusy(true);
    setSetupError(null);
    try {
      await api.activateMfa(code, setupToken);
      setSetupDone(true);
      setSetupEnrollment(null);
      setSetupToken(null);
    } catch (err) {
      setSetupError(
        err instanceof ApiError
          ? err.status === 401
            ? "That code was invalid or expired. Enter the current 6-digit code and try again."
            : err.message
          : "Unable to activate MFA.",
      );
    } finally {
      setSetupBusy(false);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    if (mfaRequired && (values.totp_code ?? "").trim().length < 6) {
      setError("root", { message: "Enter the 6-digit code from your authenticator app." });
      return;
    }
    try {
      const { data } = await api.login(values);
      if (isMfaSetupRequired(data)) {
        // No session tokens are issued until MFA is enrolled. Keep the
        // restricted setup token in memory only; never store it as a session.
        setSetupToken(data.mfa_setup_token);
        setSetupEmail(data.email);
        setSetupEnrollment(null);
        setSetupCode("");
        setSetupDone(false);
        setSetupError(null);
        return;
      }
      setSession(data.access_token, data.refresh_token, {
        userId: data.user_id,
        tenantId: data.tenant_id,
        tenantSlug: data.tenant_slug,
        email: data.email,
        fullName: data.full_name,
        roles: data.roles,
        permissions: data.permissions,
      });
      router.replace(redirectTo);
    } catch (error) {
      if (error instanceof ApiError && error.code === "MFA_REQUIRED") {
        setMfaRequired(true);
        setError("root", { message: "This account requires a second factor. Enter your code to continue." });
        return;
      }
      if (mfaRequired) {
        // The password was already accepted to reach this step, so a 401 here
        // is the second factor: clear just the code and guide a retry.
        setValue("totp_code", "");
        setError("root", {
          message:
            "That code was invalid or expired. Enter the current 6-digit code (it refreshes every 30 seconds), or one of your recovery codes.",
        });
        window.setTimeout(() => {
          document.querySelector<HTMLInputElement>('input[name="totp_code"]')?.focus();
        }, 0);
        return;
      }
      const message =
        error instanceof ApiError
          ? error.status === 401
            ? "Invalid credentials, or the account is locked."
            : error.message
          : "Unable to reach the server. Check your connection and try again.";
      setError("root", { message });
    }
  });

  return (
    <div className="relative min-h-dvh bg-background-full p-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-3">
      <div className="absolute end-6 top-[max(1.25rem,env(safe-area-inset-top))] z-10">
        <ThemeToggle />
      </div>
      <div className="grid min-h-[calc(100dvh-1rem)] grid-cols-1 gap-3 lg:grid-cols-[1.05fr_1fr]">
        <section className="relative hidden flex-col justify-between overflow-hidden rounded-[32px] bg-background-secondary-default p-10 lg:flex">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-full bg-text-primary text-headline-semibold text-background-primary-default">
              D
            </span>
            <span className="text-title-3-semibold text-text-primary">MyHRMSAdmin</span>
          </div>

          <div className="max-w-xl">
            <h1 className="text-display-3-medium text-text-primary">
              One workforce platform, from hire to exit.
            </h1>
            <p className="mt-5 max-w-md text-body-medium text-text-secondary">
              Employee records, organization structure, attendance, leave and approvals
              in a single tenant-isolated system.
            </p>
            <ul className="mt-8 flex flex-col gap-2">
              {[
                "Role-based access enforced by the API, not the UI",
                "Every tenant-owned record carries its tenant boundary",
                "Approval history and audit trail on every action",
              ].map((line) => (
                <li
                  key={line}
                  className="flex items-start gap-3 rounded-2xl bg-background-primary-default px-4 py-3 text-body-regular text-text-secondary"
                >
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-100 text-accent-700">
                    <RiShieldCheckLine className="size-3.5" aria-hidden />
                  </span>
                  {line}
                </li>
              ))}
            </ul>
          </div>

          <p className="text-caption-1-regular text-text-tertiary">
            MyHRMSAdmin · Enterprise Human Resource Management
          </p>
        </section>

        <main className="flex items-center justify-center rounded-[32px] bg-background-primary-default px-5 py-12 sm:px-10">
          <div className="w-full max-w-md">
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <span className="flex size-10 items-center justify-center rounded-full bg-text-primary text-headline-semibold text-background-primary-default">
                D
              </span>
              <span className="text-title-3-semibold text-text-primary">MyHRMSAdmin</span>
            </div>

            <h2 className="text-title-1-medium text-text-primary">
              {variant === "platform" ? "Platform sign in" : "Sign in"}
            </h2>
            <p className="mt-1 text-body-regular text-text-secondary">
              {variant === "platform"
                ? "SaaS operator access: manage customer organizations and their databases."
                : "Use your workspace credentials to continue."}
            </p>

            {setupToken || setupDone ? (
              <div className="mt-8 flex flex-col gap-4">
                {setupError && (
                  <p
                    role="alert"
                    className="rounded-2xl border border-border-error-default bg-background-tertiary-error px-3 py-2 text-body-2-medium text-text-error-primary"
                  >
                    {setupError}
                  </p>
                )}

                {setupDone ? (
                  <>
                    <div className="rounded-2xl border border-border-success-default bg-background-tertiary-success px-4 py-3">
                      <p className="text-body-2-medium text-text-success-primary">
                        Multi-factor authentication is enabled for {setupEmail ?? "your account"}.
                      </p>
                      <p className="mt-1 text-caption-1-regular text-text-secondary">
                        Sign in again with your password and your new authenticator code to continue.
                      </p>
                    </div>
                    <Button variant="primary" size="medium" className="w-full" onClick={resetSetup}>
                      Back to sign in
                    </Button>
                  </>
                ) : !setupEnrollment ? (
                  <>
                    <div className="rounded-2xl border border-border-secondary bg-background-secondary-default px-4 py-3">
                      <p className="text-body-2-medium text-text-primary">Multi-factor authentication setup required</p>
                      <p className="mt-1 text-caption-1-regular text-text-secondary">
                        Your organization requires MFA before this account can sign in
                        {setupEmail ? ` (${setupEmail})` : ""}. Your password was verified, but no
                        session was created yet. Set up an authenticator app now to continue.
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      size="medium"
                      className="w-full"
                      disabled={setupBusy}
                      onClick={() => void beginMfaSetup()}
                    >
                      {setupBusy ? "Preparing setup…" : "Set up authenticator"}
                    </Button>
                    <Button variant="secondary" size="medium" className="w-full" onClick={resetSetup}>
                      Back to sign in
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="rounded-2xl border border-border-secondary bg-background-secondary-default px-4 py-3">
                      <p className="text-body-2-medium text-text-primary">Scan this code with your authenticator app</p>
                      <p className="mt-1 text-caption-1-regular text-text-secondary">
                        Scan the QR code or enter the secret manually, then enter the 6-digit code to confirm.
                        Save your recovery codes somewhere safe.
                      </p>
                    </div>
                    <div className="flex justify-center rounded-2xl border border-border-secondary bg-white p-4">
                      <QRCode value={setupEnrollment.otpauth_url} size={160} aria-label="Authenticator setup QR code" />
                    </div>
                    <div className="rounded-2xl border border-border-secondary bg-background-secondary-default px-3 py-2">
                      <p className="text-caption-1-regular text-text-tertiary">Setup secret (manual entry)</p>
                      <p className="mt-1 break-all font-mono text-caption-1-regular text-text-primary">{setupEnrollment.secret}</p>
                    </div>
                    <div className="rounded-2xl border border-border-secondary bg-background-secondary-default px-3 py-2">
                      <p className="text-caption-1-regular text-text-tertiary">Recovery codes (save these now)</p>
                      <div className="mt-2 grid grid-cols-2 gap-1">
                        {setupEnrollment.recovery_codes.map((code) => (
                          <span key={code} className="font-mono text-caption-1-regular text-text-primary">
                            {code}
                          </span>
                        ))}
                      </div>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-body-2-medium text-text-primary">Authenticator code</span>
                      <input
                        name="mfa_setup_code"
                        value={setupCode}
                        onChange={(e) => setSetupCode(e.target.value)}
                        placeholder="123456"
                        autoComplete="one-time-code"
                        inputMode="numeric"
                        className="rounded-full border border-border-secondary bg-background-primary-default px-4 py-2.5 text-body-2-regular text-text-primary outline-none focus:border-border-brand-default"
                      />
                    </label>
                    <Button
                      variant="primary"
                      size="medium"
                      className="w-full"
                      disabled={setupBusy}
                      onClick={() => void confirmMfaSetup()}
                    >
                      {setupBusy ? "Confirming…" : "Activate MFA and continue"}
                    </Button>
                    <Button variant="secondary" size="medium" className="w-full" onClick={resetSetup}>
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            ) : (
            <form className="mt-8 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
              {errors.root?.message && (
                <p
                  role="alert"
                  className="rounded-2xl border border-border-error-default bg-background-tertiary-error px-3 py-2 text-body-2-medium text-text-error-primary"
                >
                  {errors.root.message}
                </p>
              )}

              <FormField
                control={control}
                name="tenant_slug"
                label="Workspace"
                placeholder="your-workspace"
                enterKeyHint="next"
                fieldClassName="rounded-full"
                isRequired
              />
              <FormField
                control={control}
                name="email"
                label="Work email"
                type="email"
                placeholder="you@company.com"
                autoComplete="email"
                inputMode="email"
                enterKeyHint="next"
                fieldClassName="rounded-full"
                isRequired
              />
              <FormField
                control={control}
                name="password"
                label="Password"
                type="password"
                placeholder="Your password"
                autoComplete="current-password"
                enterKeyHint="go"
                fieldClassName="rounded-full"
                isRequired
              />

              {mfaRequired && (
                <FormField
                  control={control}
                  name="totp_code"
                  label="Authenticator code"
                  placeholder="123456 or a recovery code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  enterKeyHint="done"
                  fieldClassName="rounded-full"
                  hint="6-digit code from your authenticator app, or a recovery code."
                />
              )}

              <Button
                type="submit"
                variant="primary"
                size="medium"
                className="mt-2 w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>
            )}

            {sso && ssoEntry.visible && (
              <div className="mt-6 flex flex-col gap-3">
                <div className="flex items-center gap-3" aria-hidden>
                  <span className="h-px flex-1 bg-separator-border" />
                  <span className="text-caption-1-regular text-text-tertiary">or</span>
                  <span className="h-px flex-1 bg-separator-border" />
                </div>
                <Button
                  variant="secondary"
                  size="medium"
                  className="w-full"
                  disabled={ssoEntry.disabled}
                  onClick={startSso}
                >
                  Continue with {sso.display_name}
                </Button>
                {ssoEntry.hint && (
                  <p className="text-caption-1-regular text-text-tertiary">{ssoEntry.hint}</p>
                )}
              </div>
            )}

            <p className="mt-6 text-caption-1-regular text-text-tertiary">
              {variant === "platform" ? (
                <Link href="/login" className="underline underline-offset-2 hover:text-text-secondary">
                  Customer workspace sign in
                </Link>
              ) : (
                <Link
                  href="/platform/login"
                  className="underline underline-offset-2 hover:text-text-secondary"
                >
                  Platform operator sign in
                </Link>
              )}
            </p>
            <p className="mt-4 text-caption-1-regular text-text-tertiary">
              Sessions expire after 15 minutes. Repeated failed attempts lock the account
              for 15 minutes.
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}

