"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useAuth } from "@/stores/auth-store";

/**
 * Tenant-scoped pages: returns whether the signed-in workspace matches the
 * given tenant slug and sends everyone else back to the overview.
 */
export function useTenantSlugGuard(slug: string): boolean {
  const router = useRouter();
  const tenantSlug = useAuth((state) => state.user?.tenantSlug);
  const allowed = tenantSlug?.toLowerCase() === slug;

  useEffect(() => {
    if (tenantSlug && !allowed) router.replace("/");
  }, [tenantSlug, allowed, router]);

  return allowed;
}
