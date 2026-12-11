import type { StatusTone } from "@workspace/ui/components/patterns/status-badge";

/** Shared status-to-tone mapping for platform database and provisioning states. */
export const DB_TONE: Record<string, StatusTone> = {
  active: "success",
  provisioning: "warning",
  pending: "warning",
  suspended: "danger",
  failed: "danger",
};
