"use client";

import { useEffect } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-title-2-semibold text-text-primary">We couldn&apos;t complete your request</h1>
      <p className="text-body-regular text-text-secondary">
        Something unexpected happened. Please try again.
      </p>
      <Button variant="primary" size="small" onClick={() => retry()}>
        Try again
      </Button>
    </main>
  );
}
