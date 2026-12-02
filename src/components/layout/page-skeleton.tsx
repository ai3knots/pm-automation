import { Skeleton } from "@/components/ui/skeleton";

/** The shape of a page while its data is being read. */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading…" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
