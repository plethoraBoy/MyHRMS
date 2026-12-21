"use client";

import { useEffect, useState } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";

function isTauriShell(): boolean {
  if (typeof window === "undefined") return false;
  const scope = window as unknown as Record<string, unknown>;
  return "__TAURI_INTERNALS__" in scope || "__TAURI__" in scope;
}

/**
 * Registers the PWA service worker (web only, production only) and surfaces an
 * update prompt when a new version has been installed. The native shell loads
 * its own bundled assets, so it never registers a service worker.
 */
export function PwaUpdate() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof window === "undefined" || !("serviceWorker" in navigator) || isTauriShell()) return;

    let disposed = false;
    const register = async () => {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js");
        if (disposed) return;
        if (registration.waiting) setWaiting(registration.waiting);
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              setWaiting(installing);
            }
          });
        });
        // Re-check for a new deployment when the app regains focus.
        window.addEventListener("focus", () => void registration.update());
      } catch {
        // A failed registration must never break the app; the PWA simply
        // stays in its online-only mode.
      }
    };
    void register();
    return () => {
      disposed = true;
    };
  }, []);

  if (!waiting) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 end-4 z-50 flex max-w-sm items-center gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-4 shadow-lg"
    >
      <p className="text-body-2-medium text-text-primary">A new version of MyHRMS is available.</p>
      <Button
        size="small"
        disabled={reloading}
        onClick={() => {
          setReloading(true);
          navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), {
            once: true,
          });
          waiting.postMessage("SKIP_WAITING");
        }}
      >
        Reload
      </Button>
    </div>
  );
}
