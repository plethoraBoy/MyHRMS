import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@workspace/ui"],
  reactStrictMode: true,
  // Dev-only: allow the public tunnel hostnames (Cloudflare quick tunnels
  // and Microsoft dev tunnels) to load dev assets/HMR when the app is
  // accessed through a forwarded public URL instead of localhost.
  allowedDevOrigins: ["*.trycloudflare.com", "**.inc1.devtunnels.ms"],
};

export default nextConfig;
