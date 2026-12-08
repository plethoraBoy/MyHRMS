"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Controller, useForm, type Control } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { RiArrowRightLine, RiShieldCheckLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";

import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-store";

const schema = z.object({
  tenant_slug: z.string().trim().min(1, "Workspace is required"),
  email: z.string().trim().email("Enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  const router = useRouter();
  const setSession = useAuth((state) => state.setSession);
  const token = useAuth((state) => state.accessToken);

  useEffect(() => {
    if (token) router.replace("/");
  }, [token, router]);

  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
    setError,
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { tenant_slug: "default", email: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const { data } = await api.login(values);
      setSession(data.access_token, {
        userId: data.user_id,
        tenantId: data.tenant_id,
        email: data.email,
        fullName: data.full_name,
        roles: data.roles,
        permissions: data.permissions,
      });
      router.replace("/");
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.status === 401
            ? "Invalid credentials, or the account is locked."
            : error.message
          : "Unable to reach the API. Is the gateway running?";
      setError("root", { message });
    }
  });

  return (
    <div className="grid min-h-screen grid-cols-1 bg-background-full lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden border-e border-separator-border bg-background-primary-default p-10 lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-accent-950 text-headline-semibold text-text-white">
            D
          </span>
          <span className="text-title-3-semibold text-text-primary">Dorcos HR</span>
        </div>

        <div className="max-w-xl">
          <p className="text-caption-1-semibold text-text-tertiary">Enterprise HRMS</p>
          <h1 className="mt-4 text-display-3-medium text-text-primary">
            One workforce platform, from hire to exit.
          </h1>
          <p className="mt-5 max-w-md text-body-medium text-text-secondary">
            Employee records, organisation structure, attendance, leave and approvals
            in a single tenant-isolated system.
          </p>
          <ul className="mt-8 flex flex-col gap-3">
            {[
              "Role-based access enforced by the API, not the UI",
              "Every tenant-owned record carries its tenant boundary",
              "Approval history and audit trail on every action",
            ].map((line) => (
              <li key={line} className="flex items-start gap-3 text-body-regular text-text-secondary">
                <RiShieldCheckLine className="mt-0.5 size-5 shrink-0 text-foreground-icon-primary" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
        </div>

        <p className="text-caption-1-regular text-text-tertiary">
          Dorcos HR · Enterprise Human Resource Management
        </p>
      </section>

      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="flex size-10 items-center justify-center rounded-xl bg-accent-950 text-headline-semibold text-text-white">
              D
            </span>
            <span className="text-title-3-semibold text-text-primary">Dorcos HR</span>
          </div>

          <h2 className="text-title-2-medium text-text-primary">Sign in</h2>
          <p className="mt-1 text-body-regular text-text-secondary">
            Use your workspace credentials to continue.
          </p>

          <form className="mt-8 flex flex-col gap-5" onSubmit={onSubmit} noValidate>
            {errors.root?.message && (
              <p
                role="alert"
                className="rounded-xl border border-border-error-default bg-background-error-default px-3 py-2 text-body-2-medium text-text-error-primary"
              >
                {errors.root.message}
              </p>
            )}

            <ControllerInput
              name="tenant_slug"
              label="Workspace"
              placeholder="default"
              control={control}
              error={errors.tenant_slug?.message}
            />
            <ControllerInput
              name="email"
              label="Work email"
              type="email"
              placeholder="you@company.com"
              autoComplete="email"
              control={control}
              error={errors.email?.message}
            />
            <ControllerInput
              name="password"
              label="Password"
              type="password"
              placeholder="Your password"
              autoComplete="current-password"
              control={control}
              error={errors.password?.message}
            />

            <Button
              type="submit"
              variant="primary"
              size="medium"
              className="mt-2 w-full"
              disabled={isSubmitting}
              trailingIcon={RiArrowRightLine}
            >
              {isSubmitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>

          <p className="mt-8 text-caption-1-regular text-text-tertiary">
            Sessions expire after 15 minutes. Repeated failed attempts lock the account
            for 15 minutes.
          </p>
        </div>
      </section>
    </div>
  );
}

type FieldName = "tenant_slug" | "email" | "password";

function ControllerInput({
  name,
  label,
  type,
  placeholder,
  autoComplete,
  control,
  error,
}: {
  name: FieldName;
  label: string;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  control: Control<FormValues>;
  error?: string;
}) {
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Input
          label={label}
          type={type ?? "text"}
          placeholder={placeholder}
          autoComplete={autoComplete}
          isRequired
          isInvalid={Boolean(error)}
          errorMessage={error}
          value={field.value}
          onChange={field.onChange}
          onBlur={field.onBlur}
        />
      )}
    />
  );
}
