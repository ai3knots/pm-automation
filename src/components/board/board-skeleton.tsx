import { Skeleton } from "@/components/ui/skeleton";

export function BoardSkeleton({ columns = 6 }: { columns?: number }) {
  return (
    <div role="status" aria-label="Loading the board…" className="flex gap-3 overflow-hidden">
      {Array.from({ length: columns }, (_, column) => (
        <Skeleton key={column} className="h-72 w-64 shrink-0 grow" />
      ))}
    </div>
  );
}
