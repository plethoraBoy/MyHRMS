"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiShieldKeyholeLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { api, ApiError } from "@workspace/api-client/client";
import { useSessions } from "@workspace/api-client/hooks";

/** F — the signed-in administrator's own refresh sessions (revoke any). */
export function SessionsView() {
  const queryClient = useQueryClient();
  const sessions = useSessions();
  const rows = sessions.data?.data ?? [];

  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeSession(id),
    onSuccess: () => {
      toast.success("Session revoked.");
      void queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to revoke session"),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Sessions" description="Your active sign-in sessions. Revoke any device you no longer recognize." />
      <SectionCard title="My sessions">
        <div className="p-5">
          {sessions.isLoading ? (
            <Skeleton className="h-24 rounded-2xl" />
          ) : sessions.isError ? (
            <ErrorState
              message="Sessions could not be loaded."
              retry={
                <Button variant="secondary" size="small" onClick={() => sessions.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState icon={RiShieldKeyholeLine} title="No other sessions" body="This device is your only active session." />
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((session) => (
                <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-body-2-medium text-text-primary">{session.id.slice(0, 8)}…</span>
                    <span className="block text-caption-1-regular text-text-tertiary">
                      Signed in {new Date(session.created_at).toLocaleString()} · expires {new Date(session.expires_at).toLocaleString()}
                    </span>
                  </span>
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={revoke.isPending}
                    onClick={() => {
                      if (window.confirm("Revoke this session? The user will be signed out on that device.")) revoke.mutate(session.id);
                    }}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
