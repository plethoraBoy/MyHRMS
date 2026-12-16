import { PERMISSIONS } from "@workspace/shared/permissions";

import { NAV, isPlatformWorkspace } from "./items";

/** Customer HR pages the platform operator must not use. */
export function requiresTenantWorkspace(pathname: string): boolean {
  return NAV.some(
    (item) => item.tenantOnly && (pathname === item.href || pathname.startsWith(`${item.href}/`)),
  );
}

/** Pages the signed-in user may open; everything else redirects to the overview. */
export function requiredPermission(pathname: string): string | undefined {
  if (pathname.startsWith("/users")) return PERMISSIONS.accessManage;
  if (pathname.startsWith("/platform") || pathname.startsWith("/theme")) return undefined;
  if (pathname.startsWith("/my-work")) return undefined; // permissions checked per-item below
  // Longest matching href wins: "/settings" must not shadow "/settings/modules".
  const matches = NAV.filter(
    (item) => item.href !== "/" && (pathname === item.href || pathname.startsWith(`${item.href}/`)),
  ).sort((a, b) => b.href.length - a.href.length);
  return matches[0]?.permission;
}

/** Permission required for a /my-work/* page, resolved by longest matching nav href. */
export function requiredMyWorkPermission(pathname: string): string | undefined {
  if (!pathname.startsWith("/my-work")) return undefined;
  const matches = NAV.filter(
    (item) => item.href !== "/" && (pathname === item.href || pathname.startsWith(`${item.href}/`)),
  ).sort((a, b) => b.href.length - a.href.length);
  return matches[0]?.permission;
}

/** Role-gated pages (platform administration). The API checks the same role. */
export function requiredRole(pathname: string): string | undefined {
  if (pathname.startsWith("/platform")) return "super_admin";
  return undefined;
}

/** Platform-only pages: the theme designer and the platform console. */
export function requiresPlatformWorkspace(pathname: string): boolean {
  return pathname.startsWith("/platform") || pathname.startsWith("/theme");
}

export { isPlatformWorkspace };
