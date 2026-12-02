import { ProblemBadge, ToneBadge } from "@/components/status";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

export function DueDate({
  date,
  overdue,
  dueToday,
}: {
  date: string | null;
  overdue: boolean;
  dueToday?: boolean;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2 tabular-nums">
      <span className={cn("whitespace-nowrap", !date && "text-muted-foreground")}>
        {date ? formatDate(date) : "Not confirmed"}
      </span>
      {overdue && <ProblemBadge>Overdue</ProblemBadge>}
      {dueToday && <ToneBadge tone="ours">Due today</ToneBadge>}
    </span>
  );
}
