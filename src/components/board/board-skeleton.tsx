import { Skeleton } from "@/components/ui/skeleton";

export function BoardSkeleton() {
  return (
    <div role="status" aria-label="Loading the board…" className="flex gap-3 overflow-hidden">
      {[0, 1, 2, 3].map((column) => (
        <Skeleton key={column} className="h-72 w-64 shrink-0 grow" />
      ))}
    </div>
  );
}
