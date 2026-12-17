"use client";

import { useEffect } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";

/**
 * Error boundary for the authenticated shell: the AppShell layout stays
 * mounted, so a failing page keeps navigation usable. Errors in the shell
 * itself fall through to the root boundary.
 */
export default function AppGroupError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <ErrorState
        title="This page could not be loaded"
        message="Something unexpected happened while loading this section."
        retry={
          <Button variant="primary" size="small" onClick={() => retry()}>
            Try again
          </Button>
        }
      />
    </div>
  );
}
