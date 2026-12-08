"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";

import { AppShell } from "@/components/app-shell";
import { useAuth } from "@/lib/auth-store";

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const token = useAuth((state) => state.accessToken);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (mounted && !token) router.replace("/login");
  }, [mounted, token, router]);

  if (!mounted || !token) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-8">
        <Skeleton shape="text" className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
