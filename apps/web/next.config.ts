import type { NextConfig } from "next";

// The web deployment keeps the default Node server. Native shells (Tauri)
// need a static bundle, built with NEXT_BUILD_TARGET=native. Both share the
// same source and routes; only the output mode differs.
const isNative = process.env.NEXT_BUILD_TARGET === "native";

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
    : {}),
};

export default nextConfig;
