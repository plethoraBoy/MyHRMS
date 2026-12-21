import { configurePlatform } from "@workspace/platform/platform";
import { webPlatform } from "@workspace/platform/platform-web";

let started: Promise<void> | null = null;

function inTauriShell(): boolean {
  if (typeof window === "undefined") return false;
  const scope = window as unknown as Record<string, unknown>;
  return "__TAURI_INTERNALS__" in scope || "__TAURI__" in scope;
}

/**
 * Installs the platform adapter once at app startup: the browser adapter on
 * the web/PWA, the Tauri-backed adapter (desktop or mobile) inside the shell.
 *
 * Safe to call from anywhere: the first call starts the work, later calls
 * share the same promise. On the server it is a no-op.
 */
export function ensurePlatform(): Promise<void> {
  started ??= (async () => {
    if (typeof window === "undefined") return;
    if (!inTauriShell()) {
      configurePlatform(webPlatform);
      return;
    }
    const [{ invoke }, { listen }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("@tauri-apps/api/event"),
    ]);
    const bridge = {
      invoke: <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args),
      listen: <T,>(event: string, handler: (payload: T) => void) =>
        listen<T>(event, (received) => handler(received.payload)),
    };
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const adapter = mobile
      ? (await import("@workspace/platform/platform-mobile")).createMobilePlatform(bridge)
      : (await import("@workspace/platform/platform-desktop")).createDesktopPlatform(bridge);
    configurePlatform(adapter);
  })();
  return started;
}
