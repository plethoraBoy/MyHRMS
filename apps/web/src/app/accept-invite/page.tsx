"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { RiShieldKeyholeLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { api, ApiError } from "@workspace/api-client/client";

function AcceptInviteForm() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const accept = useMutation({
    mutationFn: () => api.acceptAccessInvite({ token, password }),
    onSuccess: () => setDone(true),
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to accept this invite"),
  });

  if (!token) {
    return <p className="text-body-2-regular text-text-secondary">This invite link is missing its token. Ask your administrator for a new link.</p>;
  }

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-title-3-semibold text-text-primary">Account created</p>
        <p className="text-body-2-regular text-text-secondary">You can now sign in with your email and the password you set.</p>
        <Link href="/login" className="text-body-2-medium text-text-accent hover:underline">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form
      className="flex w-full max-w-sm flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (password.length < 12) {
          setError("Password must be at least 12 characters.");
          return;
        }
        if (password !== confirm) {
          setError("Passwords do not match.");
          return;
        }
        setError(null);
        accept.mutate();
      }}
    >
      <Input label="New password" type="password" value={password} onChange={setPassword} hint="Minimum 12 characters." />
      <Input label="Confirm password" type="password" value={confirm} onChange={setConfirm} />
      {error && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={password.length < 12 || password !== confirm || accept.isPending}>
        {accept.isPending ? "Creating account…" : "Accept invite"}
      </Button>
    </form>
  );
}

export default function AcceptInvitePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background-full p-6">
      <div className="flex w-full max-w-md flex-col items-center gap-6 rounded-[32px] border border-border-button-default bg-background-primary-default p-8">
        <span className="flex size-12 items-center justify-center rounded-full bg-text-primary text-background-primary-default">
          <RiShieldKeyholeLine className="size-6" aria-hidden />
        </span>
        <div className="flex flex-col items-center gap-1 text-center">
          <h1 className="text-title-2-medium text-text-primary">You&apos;re invited</h1>
          <p className="text-body-2-regular text-text-secondary">Set your password to activate your account.</p>
        </div>
        <Suspense fallback={null}>
          <AcceptInviteForm />
        </Suspense>
      </div>
    </main>
  );
}
