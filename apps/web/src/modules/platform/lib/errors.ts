import { toast } from "@workspace/ui/components/base/toast/toast";
import { ApiError } from "@workspace/api-client/client";

/** One platform-wide error toast: server message when available, fallback otherwise. */
export function toastApiError(error: unknown, fallback: string) {
  toast.error(error instanceof ApiError ? error.message : fallback);
}
