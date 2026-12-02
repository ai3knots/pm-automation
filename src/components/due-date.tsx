import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/dates";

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
    <span className="flex items-center gap-2 whitespace-nowrap">
      {date ? formatDate(date) : "Not confirmed"}
      {overdue && <Badge variant="destructive">Overdue</Badge>}
      {dueToday && <Badge variant="outline">Due today</Badge>}
    </span>
  );
}
