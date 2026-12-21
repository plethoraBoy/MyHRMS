/**
 * Minimal bridge the native shell injects. The platform package stays
 * framework-agnostic: it never imports Tauri itself, so web builds and unit
 * tests do not carry native dependencies.
 */
export interface NativeBridge {
  /** Invoke a Rust command registered by the Tauri shell. */
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** Subscribe to a native event; resolves to an unsubscribe function. */
  listen<T>(event: string, handler: (payload: T) => void): Promise<() => void>;
}

/** True when running inside a Tauri webview (desktop or mobile). */
export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const scope = window as unknown as Record<string, unknown>;
  return "__TAURI_INTERNALS__" in scope || "__TAURI__" in scope;
}

/** True for the Android/iOS webviews, false for desktop and browser. */
export function isMobileRuntime(): boolean {
  if (!isTauriRuntime()) return false;
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua);
}
