import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col items-center justify-center gap-4 p-8 text-center">
      <p className="text-caption-1-semibold text-text-tertiary">404</p>
      <h1 className="text-title-2-semibold text-text-primary">Page not found</h1>
      <p className="text-body-regular text-text-secondary">
        The page you are looking for does not exist or has moved.
      </p>
      <Link
        href="/"
        className="rounded-xl bg-button-primary px-4 py-2 text-body-2-medium text-text-white outline-none transition-colors focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        Back to overview
      </Link>
    </main>
  );
}
