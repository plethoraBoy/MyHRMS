import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-8" aria-busy="true" aria-label="Loading page">
      <Skeleton shape="text" className="h-8 w-64" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
