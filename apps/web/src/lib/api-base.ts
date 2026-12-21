/**
 * API base URL for every client.
 *
 * The web app keeps its existing behavior: on this machine it calls the
 * gateway directly on localhost, otherwise it uses NEXT_PUBLIC_API_BASE_URL.
 *
 * The native shell has no "this machine" backend: a phone's localhost is the
 * phone. So a native build uses only the configured URL, falls back to
 * localhost in development, and fails loudly in production rather than
 * silently sending HR data to the wrong place.
 */
export function apiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (process.env.NEXT_PUBLIC_APP_TARGET === "native") {
    if (configured) return configured;
    // During prerender (static export) no request is made: the placeholder is
    // never used server-side. In the browser, a production native app without
    // a configured API origin fails loudly instead of calling the device.
    if (typeof window === "undefined" || process.env.NODE_ENV !== "production") {
      return "http://localhost:8080";
    }
    throw new Error(
      "NEXT_PUBLIC_API_BASE_URL is required for production native builds",
    );
  }

  const fallback = configured || "http://localhost:8080";
  if (typeof window !== "undefined") {
    const hostname = window.location.hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return "http://localhost:8080";
    }
  }
  return fallback;
}
