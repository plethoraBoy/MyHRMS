"use client";

import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { hasPermission } from "@workspace/shared/permissions";

import { AppShell } from "@/components/app-shell";
import { api } from "@workspace/api-client/client";
import { useAuth } from "@/stores/auth-store";
import { activePreviewGrant, useTenantPreview } from "@/stores/preview-store";
import {
  isPlatformWorkspace,
  requiredMyWorkPermission,
  requiredPermission,
  requiredRole,
  requiresPlatformWorkspace,
  requiresTenantWorkspace,
} from "@/lib/navigation";

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const token = useAuth((state) => state.accessToken);
  const user = useAuth((state) => state.user);
  const [mounted, setMounted] = useState(false);
  // Native shells persist the session in async OS secure storage, so the
  // store may still be rehydrating on first paint. Never redirect before it
  // finishes or a returning native user is bounced to /login.
  const [hydrated, setHydrated] = useState(() => useAuth.persist.hasHydrated());

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (useAuth.persist.hasHydrated()) {
      setHydrated(true);
      return;
    }
    return useAuth.persist.onFinishHydration(() => setHydrated(true));
  }, []);

  useEffect(() => {
    if (mounted && hydrated && !token) router.replace("/login");
  }, [mounted, hydrated, token, router]);

  // Tenant branding: apply the stored primary colour to accent tokens.
  // Tenant workspaces only — the platform console keeps platform styling.
  useEffect(() => {
    if (!token || !user || isPlatformWorkspace(user.tenantSlug)) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await api.tenantSettings();
        const color = result.data["brand.primary_color"]?.trim();
        if (!cancelled && color && /^#[0-9a-fA-F]{6}$/.test(color)) {
          const root = document.documentElement.style;
          root.setProperty("--color-accent-500", color);
          root.setProperty("--color-accent-600", color);
        }
      } catch {
        // Branding is cosmetic; fall back to platform defaults silently.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, user]);

  // UI-first redirect; the API rejects the request anyway. No page flicker.
  const permission = requiredPermission(pathname) ?? requiredMyWorkPermission(pathname);
  const role = requiredRole(pathname);
  const platformOnly = requiresPlatformWorkspace(pathname);
  const tenantOnly = requiresTenantWorkspace(pathname);
  // Tenant preview: an active support grant lets the platform operator open
  // tenant pages (and hides the platform console) until it expires or exits.
  // The store is read reactively and a timer flips the flag at expiry, so the
  // layout leaves preview mode without waiting for a navigation.
  const grantId = useTenantPreview((state) => state.grantId);
  const grantExpiresAt = useTenantPreview((state) => state.expiresAt);
  const [grantExpired, setGrantExpired] = useState(false);
  useEffect(() => {
    setGrantExpired(false);
    if (!grantExpiresAt) return;
    const remaining = new Date(grantExpiresAt).getTime() - Date.now();
    if (remaining <= 0) {
      setGrantExpired(true);
      return;
    }
    const timer = setTimeout(() => setGrantExpired(true), remaining);
    return () => clearTimeout(timer);
  }, [grantId, grantExpiresAt]);
  const previewing = Boolean(
    user && isPlatformWorkspace(user.tenantSlug) && !grantExpired && activePreviewGrant(),
  );
  const blocked = Boolean(
    mounted &&
      token &&
      user &&
      ((permission && !hasPermission(user.permissions, permission)) ||
        (role && !user.roles.includes(role) && !previewing) ||
        (platformOnly && !isPlatformWorkspace(user.tenantSlug)) ||
        (platformOnly && previewing) ||
        (tenantOnly && isPlatformWorkspace(user.tenantSlug) && !previewing)),
  );

  useEffect(() => {
    if (blocked) router.replace("/");
  }, [blocked, router]);

  if (!mounted || !token || blocked) {
    return (
      <div className="flex w-full flex-col gap-4 p-4 sm:p-5 lg:p-6 xl:p-8">
        <Skeleton shape="text" className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return <AppShell>{children}</AppShell>;
}
