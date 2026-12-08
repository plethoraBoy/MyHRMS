"use client";

import { configureApiClient } from "@workspace/api-client/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { useAuth } from "@/lib/auth-store";

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => {
    // The api client stays store-agnostic; the app injects session access here.
    configureApiClient({
      baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080",
      getToken: () => useAuth.getState().accessToken,
      onUnauthorized: () => useAuth.getState().clear(),
    });
    return new QueryClient({
      defaultOptions: {
        queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
      },
    });
  });

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
