"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Layers, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { DeliverableBoard } from "@/components/board/lazy";
import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { NextSteps } from "@/components/next-steps";
import { DeliverableStatusBadge, ProblemBadge, ReviewStateBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WaitingOn } from "@/components/waiting-on";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import { deliverableTitle, describeRounds, type StaffDeliverableDto } from "@/lib/domain";

import { DeliverableForm } from "./deliverable-form";

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Row({ deliverable: d }: { deliverable: StaffDeliverableDto }) {
  const title = deliverableTitle(d);
  return (
    <li className="flex flex-col gap-2.5 py-4 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 grow flex-wrap items-center gap-x-3 gap-y-1.5">
          <Link
            className="font-heading font-semibold wrap-anywhere hover:underline"
            href={`/projects/${d.projectId}/deliverables/${d.id}`}
          >
            {title}
          </Link>
          <DeliverableStatusBadge status={d.status} />
          {d.rounds.used > 0 &&
            (d.rounds.over > 0 ? (
              <ProblemBadge>Rounds: {describeRounds(d.rounds)}, over allowance</ProblemBadge>
            ) : (
              <span className="text-xs text-muted-foreground">
                Rounds: {describeRounds(d.rounds)}
              </span>
            ))}
          {d.review && d.review !== "sent" && d.review !== "lapsed" && (
            <ReviewStateBadge state={d.review} />
          )}
        </div>
        <FormDialog title={`Edit ${title}`} trigger="Edit" variant="outline" size="sm" side>
          {(close) => <DeliverableForm projectId={d.projectId} deliverable={d} onSaved={close} />}
        </FormDialog>
      </div>
      <dl className="grid gap-x-5 gap-y-2 text-sm sm:grid-cols-[1.1fr_0.8fr_1.5fr]">
        <Fact term="Waiting on">
          <WaitingOn item={d} />
        </Fact>
        <Fact term="Due">
          <DueDate date={d.dueDate} overdue={d.overdue} />
        </Fact>
        <Fact term="Next step">
          <NextSteps client={d.clientNextStep} internal={d.internalNextStep} />
        </Fact>
      </dl>
    </li>
  );
}

export function DeliverablesSection({
  projectId,
  deliverables,
}: {
  projectId: string;
  deliverables: StaffDeliverableDto[];
}) {
  const queryClient = useQueryClient();
  const restore = useMutation({
    mutationFn: (id: string) =>
      api(`/deliverables/${id}/archive`, { method: "PATCH", body: { archived: false } }),
    meta: { success: "Deliverable restored" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const layout = useSearchParams().get("deliverables") === "board" ? "board" : "list";
  const current = deliverables.filter((d) => !d.archived);
  const archived = deliverables.filter((d) => d.archived);

  return (
    <Section
      title="Deliverables"
      actions={
        <>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            aria-label="Show deliverables as"
            value={layout}
            onValueChange={(next) => next && setAddress({ deliverables: next === "board" ? next : "" })}
          >
            <ToggleGroupItem value="list">List</ToggleGroupItem>
            <ToggleGroupItem value="board">Board</ToggleGroupItem>
          </ToggleGroup>
          <FormDialog
            title="Add deliverable"
            size="sm"
            icon={<Plus data-icon="inline-start" aria-hidden="true" />}
            side
          >
            {(close) => <DeliverableForm projectId={projectId} onSaved={close} />}
          </FormDialog>
        </>
      }
    >
      {current.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No deliverables yet."
          description="Add each piece of work on this book, such as the cover or an editorial review."
        />
      ) : layout === "board" ? (
        <DeliverableBoard mine={false} projectId={projectId} />
      ) : (
        <ul className="divide-y">
          {current.map((d) => (
            <Row key={d.id} deliverable={d} />
          ))}
        </ul>
      )}
      {archived.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Archived ({archived.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {archived.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3">
                <Link
                  className="hover:underline"
                  href={`/projects/${projectId}/deliverables/${d.id}`}
                >
                  {deliverableTitle(d)}
                </Link>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={restore.isPending}
                  onClick={() => restore.mutate(d.id)}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <FormError error={restore.error} />
    </Section>
  );
}
