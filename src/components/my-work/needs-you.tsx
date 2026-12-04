"use client";

import { PartyPopper } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { DueDate } from "@/components/due-date";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { ProblemBadge, ReviewStateBadge } from "@/components/status";
import { TaskStageButton } from "@/components/tasks/task-stage-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { describeRounds } from "@/lib/domain";
import type { QueueItem } from "@/lib/queue";

/** The page where this can be dealt with. */
const placeOf = (item: QueueItem) => {
  if (item.kind === "proposals") return "/agent-inbox";
  if (item.kind === "task") return `/projects/${item.projectId}/tasks/${item.id}`;
  return item.kind === "deliverable"
    ? `/projects/${item.projectId}/deliverables/${item.id}`
    : `/projects/${item.projectId}`;
};

const actionOf = (item: QueueItem) =>
  item.review === "awaiting_review" ? "Review" : item.review ? "Open to send" : "Open";

function Row({ item }: { item: QueueItem }) {
  const titleId = useId();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5 first:pt-0 last:pb-0">
      <div className="flex min-w-0 grow basis-72 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {item.kind === "task" && <Badge variant="secondary">Task</Badge>}
          {item.kind === "concern" && <ProblemBadge>Major concern</ProblemBadge>}
          {item.kind === "proposals" && <Badge variant="secondary">Voice agent</Badge>}
          {item.review && <ReviewStateBadge state={item.review} />}
          {item.rounds && (
            <ProblemBadge>Over allowance: {describeRounds(item.rounds)}</ProblemBadge>
          )}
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
        {item.kind === "task" ? (
          item.canFinish && (
            <TaskStageButton taskId={item.id} taskTitle={item.title} to="completed" label="Complete" />
          )
        ) : (
          <Button asChild size="sm" variant={item.review === "awaiting_review" ? "default" : "outline"}>
            <Link href={placeOf(item)} aria-describedby={titleId}>
              {actionOf(item)}
            </Link>
          </Button>
        )}
      </div>
    </li>
  );
}

export function NeedsYou({ items }: { items: QueueItem[] }) {
  return (
    <Section
      title="Needs you"
      description="Major concerns first, then late work, today, reviews and allowances."
    >
      {items.length === 0 ? (
        <EmptyState
          icon={PartyPopper}
          title="Nothing is overdue or due today."
          description="Nothing is waiting for your review either."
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
