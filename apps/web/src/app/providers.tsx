"use client";

import { configureApiClient } from "@workspace/api-client/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";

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

  // Never reuse one user's cached data for another session.
  useEffect(() => {
    let previousUserId = useAuth.getState().user?.userId ?? null;
    return useAuth.subscribe((state) => {
      const nextUserId = state.user?.userId ?? null;
      if (nextUserId !== previousUserId) {
        client.clear();
        previousUserId = nextUserId;
      }
    });
  }, [client]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
