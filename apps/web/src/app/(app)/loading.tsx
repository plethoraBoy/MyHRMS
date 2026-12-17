import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";

/** Loading state inside the authenticated shell (sidebar stays usable). */
export default function AppGroupLoading() {
  return (
    <div
      className="flex w-full flex-col gap-4"
      aria-busy="true"
      aria-label="Loading page"
    >
      <Skeleton shape="text" className="h-8 w-64" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}
