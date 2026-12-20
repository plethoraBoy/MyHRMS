import type { ReactNode } from "react";

import { hasAnyPermission } from "@workspace/shared/permissions";

/**
 * Shows `children` only when the session holds at least one of the required
 * permissions, otherwise `fallback`.
 *
 * This is a UI visibility helper, never a security boundary: the Rust API
 * authorizes every guarded action again.
 */
export interface PermissionGateProps {
  permissions: readonly string[];
  require: string | readonly string[];
  fallback?: ReactNode;
  children: ReactNode;
}

export function PermissionGate({
  permissions,
  require,
  fallback = null,
  children,
}: PermissionGateProps) {
  const required = typeof require === "string" ? [require] : require;
  return hasAnyPermission(permissions, required) ? <>{children}</> : <>{fallback}</>;
}

/** The standard fallback for a route the current user cannot open. */
export function AccessDenied({ message = "You do not have permission to view this." }: { message?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <p className="text-title-3-semibold text-text-primary">Access denied</p>
      <p className="max-w-sm text-body-2-regular text-text-secondary">{message}</p>
    </div>
  );
}
