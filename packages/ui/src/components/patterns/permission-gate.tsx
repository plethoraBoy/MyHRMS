import type { ReactNode } from "react";

import { hasAnyPermission } from "@workspace/shared/permissions";

export interface PermissionGateProps {
  /** Permissions the current user holds (from the session). */
  permissions: readonly string[];
  /** One permission, or any of a list. */
  require: string | readonly string[];
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * UI visibility helper only. Every action it guards is authorized again by
 * the Rust API; never treat this as the security boundary.
 */
export function PermissionGate({
  permissions,
  require,
  fallback = null,
  children,
}: PermissionGateProps) {
  const required = typeof require === "string" ? [require] : require;
  return hasAnyPermission(permissions, required) ? <>{children}</> : <>{fallback}</>;
}

export function AccessDenied({ message = "You do not have permission to view this." }: { message?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
      <p className="text-title-3-semibold text-text-primary">Access denied</p>
      <p className="max-w-sm text-body-2-regular text-text-secondary">{message}</p>
    </div>
  );
}
