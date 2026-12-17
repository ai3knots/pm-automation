"use client";

import { PartyPopper } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { DueDate } from "@/components/due-date";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { ProblemBadge, ToneBadge } from "@/components/status";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { QueueItem } from "@/lib/queue";

/** The page where this can be dealt with. */
const placeOf = (item: QueueItem) => {
  if (item.kind === "proposals") return "/agent-inbox?tab=queue";
  return item.kind === "concern"
    ? `/projects/${item.projectId}`
    : `/projects/${item.projectId}/tasks/${item.id}`;
};

function Row({ item }: { item: QueueItem }) {
  const titleId = useId();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5 first:pt-0 last:pb-0">
      <div className="flex min-w-0 grow basis-72 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {item.kind === "client" && <ToneBadge tone="ours">Client work</ToneBadge>}
          {item.kind === "task" && <Badge variant="secondary">Task</Badge>}
          {item.kind === "concern" && <ProblemBadge>Major concern</ProblemBadge>}
          {item.kind === "proposals" && <Badge variant="secondary">Voice agent</Badge>}
        </div>
        <Link id={titleId} href={placeOf(item)} className="font-semibold wrap-anywhere hover:underline">
          {item.title}
        </Link>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <Link href={`/projects/${item.projectId}`} className="hover:underline">
            {item.bookTitle}
          </Link>
          {item.who && <span>With {item.who}</span>}
          {item.dueDate && (
            <span className="inline-flex items-center gap-1.5">
              Due <DueDate date={item.dueDate} overdue={item.overdue} dueToday={item.dueToday} />
            </span>
          )}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {item.canFinish ? (
          <TaskStageButton taskId={item.id} taskTitle={item.title} to="completed" label="Complete" />
        ) : (
          <Button asChild size="sm" variant="outline">
            <Link href={placeOf(item)} aria-describedby={titleId}>
              Open
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}

export function NeedsYou({
  items,
  filterActive = false,
  onClearFilter,
}: {
  items: QueueItem[];
  filterActive?: boolean;
  onClearFilter?: () => void;
}) {
  return (
    <Section
      title={`Needs you (${items.length})`}
      description="Major concerns first, then late work, today and voice agent suggestions."
      actions={
        filterActive && onClearFilter ? (
          <Button type="button" variant="ghost" size="sm" onClick={onClearFilter}>
            Show all
          </Button>
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <EmptyState
          icon={PartyPopper}
          title={filterActive ? "No items match this filter." : "Nothing is overdue or due today."}
          description={
            filterActive
              ? "Click Show all to see the full queue."
              : "No open concerns or voice agent suggestions either."
          }
        />
      ) : (
        <ul className="divide-y">
          {items.map((item) => (
            <Row key={item.key} item={item} />
          ))}
        </ul>
      )}
    </Section>
  );
}
