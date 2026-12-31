import type { NextConfig } from "next";

// The web deployment keeps the default Node server. Native shells (Tauri)
// need a static bundle, built with NEXT_BUILD_TARGET=native. Both share the
// same source and routes; only the output mode differs.
const isNative = process.env.NEXT_BUILD_TARGET === "native";
const isDev = process.env.NODE_ENV === "development";
const isProduction = process.env.NODE_ENV === "production";

/**
 * Browser API origins for `connect-src`: the app calls the gateway at
 * NEXT_PUBLIC_API_BASE_URL (or localhost:8080 in local dev — see
 * src/lib/api-base.ts). Derived at config load so a cross-origin gateway
 * keeps working without loosening the policy to `https:`.
 */
function apiConnectOrigins(): string {
  const origins = ["'self'", "http://localhost:8080", "ws://localhost:8080"];
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (configured) {
    try {
      const url = new URL(configured);
      origins.push(url.origin);
      origins.push(
        url.protocol === "https:"
          ? `wss://${url.host}`
          : `ws://${url.host}`,
      );
    } catch {
      // A malformed configured URL fails at the API layer already; do not
      // widen the CSP to compensate.
    }
  }
  return [...new Set(origins)].join(" ");
}

// No-nonce CSP (per the Next.js CSP guide): a nonce strategy would force
// dynamic rendering of every page and cannot apply to the native static
// export at all. `'unsafe-inline'` remains for script/style because the
// root layout's theme bootstrap and Next's RSC payloads are inline on
// statically generated pages; everything else is locked to 'self' (plus
// the configured API origin), with plugins, framing, and base/form targets
// denied. Tightening to nonces is tracked in docs/SECURITY_HARDENING_STATUS.md.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${apiConnectOrigins()}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isProduction ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  { key: "X-Frame-Options", value: "DENY" },
  ...(isProduction
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  transpilePackages: ["@workspace/ui"],
  reactStrictMode: true,
  // Dev-only: allow the public tunnel hostnames (Cloudflare quick tunnels
  // and Microsoft dev tunnels) to load dev assets/HMR when the app is
  // accessed through a forwarded public URL instead of localhost.
  allowedDevOrigins: ["*.trycloudflare.com", "**.inc1.devtunnels.ms"],
  ...(isNative
    ? {
        output: "export" as const,
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {
        async headers() {
          return [{ source: "/:path*", headers: securityHeaders }];
        },
      }),
};

export default nextConfig;
