"use client";

import { api, configureApiClient } from "@workspace/api-client/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DirectionProvider } from "@workspace/ui/components/foundations/direction/direction";
import { useEffect, useState } from "react";

import { PwaUpdate } from "@/components/pwa-update";

import { useAuth } from "@/stores/auth-store";
import { apiBaseUrl } from "@/lib/api-base";
import { ensurePlatform } from "@/lib/platform-bootstrap";
import { activePreviewGrant } from "@/stores/preview-store";

let inFlightRefresh: Promise<string | null> | null = null;

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => {
    // The api client stays store-agnostic; the app injects session access here.
    configureApiClient({
      // `||` not `??`: an inherited empty value must not turn API calls into
      // same-origin requests against the Next.js server.
      baseUrl: apiBaseUrl(),
      getToken: () => useAuth.getState().accessToken,
      getSupportGrant: () => activePreviewGrant(),
      onUnauthorized: () => useAuth.getState().clear(),
      // Rotate the refresh token once per 401; concurrent failures share it
      // through the in-flight promise so the single-use token is not replayed.
      onRefresh: () => {
        inFlightRefresh ??= (async () => {
          const { refreshToken, user } = useAuth.getState();
          if (!refreshToken || !user) return null;
          try {
            const { data } = await api.refresh(refreshToken);
            useAuth.getState().setSession(data.access_token, data.refresh_token, {
              ...user,
              roles: data.roles,
              permissions: data.permissions,
            });
            return data.access_token;
          } catch {
            // Another tab rotated the shared token first (server answers 409
            // and keeps the family alive): adopt its token instead of logging out.
            const current = useAuth.getState();
            if (current.refreshToken && current.refreshToken !== refreshToken && current.accessToken) {
              return current.accessToken;
            }
            current.clear();
            return null;
          } finally {
            inFlightRefresh = null;
          }
        })();
        return inFlightRefresh;
      },
    });
    return new QueryClient({
      defaultOptions: {
        queries: { staleTime: 30_000, gcTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false },
      },
    });
  });

  // Install the platform adapter once (browser, Tauri desktop or mobile).
  useEffect(() => {
    void ensurePlatform();
  }, []);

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

  return (
    <DirectionProvider locale="en-US">
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
      <PwaUpdate />
    </DirectionProvider>
  );
}
