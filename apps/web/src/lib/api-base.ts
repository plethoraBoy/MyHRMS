/**
 * API base URL that works both locally and through a public tunnel:
 * on this machine it calls the gateway directly on localhost; from any
 * other origin (e.g. a forwarded public URL) it uses the configured
 * NEXT_PUBLIC_API_BASE_URL.
 */
export function apiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8080";
  if (typeof window !== "undefined") {
    const hostname = window.location.hostname;
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return "http://localhost:8080";
    }
  }
  return configured;
}
