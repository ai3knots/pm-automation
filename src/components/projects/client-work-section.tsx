"use client";

import { Layers, Plus } from "lucide-react";
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { NextSteps } from "@/components/next-steps";
import { ProblemBadge, TaskStageBadge } from "@/components/status";
import { ClientBadges } from "@/components/tasks/client-badges";
import { TaskForm } from "@/components/tasks/task-form";
import { Button } from "@/components/ui/button";
import { WaitingOn } from "@/components/waiting-on";
import {
  type CardOptionsDto,
  deliverableTitle,
  type StaffDeliverableDto,
  type TaskDto,
} from "@/lib/domain";

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Row({ item, card }: { item: StaffDeliverableDto; card?: TaskDto }) {
  return (
    <li className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <Link
          className="font-heading font-semibold wrap-anywhere hover:underline"
          href={`/projects/${item.projectId}/tasks/${item.id}`}
        >
          {deliverableTitle(item)}
        </Link>
        {card && <TaskStageBadge stage={card.stage} />}
        {card && <ClientBadges card={card} />}
        {item.rounds.over > 0 && card?.client?.overAllowance && (
          <ProblemBadge>Rounds: {card.client.overAllowance}, over allowance</ProblemBadge>
        )}
      </div>
      <dl className="grid gap-x-5 gap-y-2 text-sm sm:grid-cols-[1.1fr_0.8fr_1.5fr]">
        <Fact term="Waiting on">
          <WaitingOn item={item} />
        </Fact>
        <Fact term="Due">
          <DueDate date={item.dueDate} overdue={item.overdue} />
        </Fact>
        <Fact term="Next step">
          <NextSteps client={item.clientNextStep} internal={item.internalNextStep} />
        </Fact>
      </dl>
    </li>
  );
}

/** The project's client-facing cards, with what the client would be told about each. */
export function ClientWorkSection({
  projectId,
  selfId,
  options,
  items,
  tasks,
}: {
  projectId: string;
  selfId: string;
  options: CardOptionsDto;
  items: StaffDeliverableDto[];
  tasks: TaskDto[];
}) {
  const cards = new Map(tasks.map((task) => [task.id, task]));
  const current = items.filter((item) => !item.archived);
  const cancelled = items.filter((item) => item.archived);

  return (
    <Section
      title="Client work"
      actions={
        <>
          <Button asChild variant="ghost" size="sm">
            <Link href={`/projects/${projectId}/tasks?show=client`}>Open the board</Link>
          </Button>
          <FormDialog
            title="Add client work"
            size="sm"
            icon={<Plus data-icon="inline-start" aria-hidden="true" />}
            side
          >
            {(close) => (
              <TaskForm
                projectId={projectId}
                selfId={selfId}
                options={options}
                clientWork
                onSaved={close}
              />
            )}
          </FormDialog>
        </>
      }
    >
      {current.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No client work yet."
          description="Add each piece of work the client will hear about, such as the cover or an editorial review."
        />
      ) : (
        <ul className="divide-y">
          {current.map((item) => (
            <Row key={item.id} item={item} card={cards.get(item.id)} />
          ))}
        </ul>
      )}
      {cancelled.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Cancelled ({cancelled.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {cancelled.map((item) => (
              <li key={item.id}>
                <Link
                  className="hover:underline"
                  href={`/projects/${projectId}/tasks/${item.id}`}
                >
                  {deliverableTitle(item)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}
