"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Spinner } from "@workspace/ui/components/base/spinner/spinner";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { api, ApiError } from "@workspace/api-client/client";

import { useAuth } from "@/stores/auth-store";

/** Finishes an OIDC sign-in: the backend callback redirected here with a
 * one-time code, which is exchanged for the session (never tokens in the URL). */
export default function SsoCallbackPage() {
  const router = useRouter();
  const setSession = useAuth((state) => state.setSession);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    if (!code) {
      setError("Missing sign-in code. Start again from the sign-in page.");
      return;
    }
    api
      .ssoExchange(code)
      .then(({ data }) => {
        setSession(data.access_token, data.refresh_token, {
          userId: data.user_id,
          tenantId: data.tenant_id,
          tenantSlug: data.tenant_slug,
          email: data.email,
          fullName: data.full_name,
          roles: data.roles,
          permissions: data.permissions,
        });
        const returnTo = params.get("return_to");
        router.replace(returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/");
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : "Unable to complete sign-in. Is the API running?");
      });
  }, [router, setSession]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background-full p-6">
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-8 text-center">
          <p role="alert" className="text-body-2-medium text-text-error-primary">
            {error}
          </p>
          <Button variant="primary" size="small" onClick={() => router.replace("/login")}>
            Back to sign in
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background-full">
      <Spinner size="lg" />
      <p className="text-body-2-regular text-text-secondary">Signing you in…</p>
    </div>
  );
}
