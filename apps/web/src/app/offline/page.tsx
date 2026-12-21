import type { Metadata } from "next";

export const metadata: Metadata = { title: "Offline · MyHRMS" };

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background-full p-6">
      <div className="max-w-md rounded-3xl border border-border-button-default bg-background-primary-default p-8 text-center">
        <h1 className="text-title-3-semibold text-text-primary">You are offline</h1>
        <p className="mt-2 text-body-2-regular text-text-secondary">
          MyHRMS needs a connection for your HR data. Check your network and try again. Your session
          stays signed in.
        </p>
      </div>
    </main>
  );
}
