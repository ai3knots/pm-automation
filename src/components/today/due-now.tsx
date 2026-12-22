import Link from "next/link";
import { useId } from "react";

import { DueDate } from "@/components/due-date";
import { Section } from "@/components/layout/section";
import { ProblemBadge } from "@/components/status";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { Button } from "@/components/ui/button";
import type { QueueItem } from "@/lib/queue";

/** The page where this can be dealt with. */
const placeOf = (item: QueueItem) =>
  item.kind === "concern" ? `/projects/${item.projectId}` : `/projects/${item.projectId}/tasks/${item.id}`;

function Row({ item }: { item: QueueItem }) {
  const titleId = useId();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <Link id={titleId} href={placeOf(item)} className="font-semibold wrap-anywhere hover:underline">
            {item.title}
          </Link>
          {item.kind === "concern" && <ProblemBadge>Major concern</ProblemBadge>}
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <Link href={`/projects/${item.projectId}`} className="hover:underline">
            {item.bookTitle}
          </Link>
          {item.who && <span>With {item.who}</span>}
          {item.dueDate && <DueDate date={item.dueDate} overdue={item.overdue} dueToday={item.dueToday} />}
        </p>
      </div>
      {item.canFinish ? (
        <TaskStageButton taskId={item.id} taskTitle={item.title} to="completed" label="Complete" />
      ) : (
        <Button asChild size="sm" variant="outline">
          <Link href={placeOf(item)} aria-describedby={titleId}>
            Open
          </Link>
        </Button>
      )}
    </li>
  );
}

/** Cards that are late or due today. Nothing shows when there are none. */
export function DueNow({ items }: { items: QueueItem[] }) {
  if (items.length === 0) return null;
  return (
    <Section title={`Late or due today (${items.length})`}>
      <ul className="divide-y">
        {items.map((item) => (
          <Row key={item.key} item={item} />
        ))}
      </ul>
    </Section>
  );
}
