"use client";

import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { hasPermission } from "@workspace/shared/permissions";

import { AppShell } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-store";
import { requiredPermission } from "@/lib/navigation";

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const token = useAuth((state) => state.accessToken);
  const user = useAuth((state) => state.user);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (mounted && !token) router.replace("/login");
  }, [mounted, token, router]);

  // UI-first redirect; the API rejects the request anyway. No page flicker.
  const blocked = Boolean(
    mounted &&
      token &&
      user &&
      requiredPermission(pathname) &&
      !hasPermission(user.permissions, requiredPermission(pathname) as string),
  );

  useEffect(() => {
    if (blocked) router.replace("/");
  }, [blocked, router]);

  if (!mounted || !token || blocked) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-8">
        <Skeleton shape="text" className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
