"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { DeliverableBoard } from "@/components/board/lazy";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { NextSteps } from "@/components/next-steps";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import {
  DELIVERABLE_STATUS_LABELS,
  deliverableTitle,
  describeRounds,
  REVIEW_STATE_LABELS,
  type StaffDeliverableDto,
} from "@/lib/domain";

import { DeliverableForm } from "./deliverable-form";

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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const [layout, setLayout] = useState("list");
  const current = deliverables.filter((d) => !d.archived);
  const archived = deliverables.filter((d) => d.archived);

  return (
    <section aria-labelledby="deliverables-heading" className="grid gap-3">
      <div className="flex items-center justify-between">
        <h2 id="deliverables-heading" className="text-lg font-semibold">
          Deliverables
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            aria-label="Show deliverables as"
            value={layout}
            onValueChange={(next) => next && setLayout(next)}
          >
            <ToggleGroupItem value="list">List</ToggleGroupItem>
            <ToggleGroupItem value="board">Board</ToggleGroupItem>
          </ToggleGroup>
          <FormDialog title="Add deliverable" size="sm" side>
            {(close) => <DeliverableForm projectId={projectId} onSaved={close} />}
          </FormDialog>
        </div>
      </div>
      {current.length === 0 ? (
        <p className="text-muted-foreground">No deliverables yet.</p>
      ) : layout === "board" ? (
        <DeliverableBoard mine={false} projectId={projectId} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Deliverable</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Waiting on</TableHead>
              <TableHead>Due</TableHead>
              <TableHead>Next step</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {current.map((d) => (
              <TableRow key={d.id}>
                <TableCell className="font-medium">
                  <Link className="hover:underline" href={`/projects/${projectId}/deliverables/${d.id}`}>
                    {deliverableTitle(d)}
                  </Link>
                </TableCell>
                <TableCell>
                  <span className="grid">
                    <span>{DELIVERABLE_STATUS_LABELS[d.status]}</span>
                    {d.rounds.used > 0 && (
                      <span
                        className={
                          d.rounds.over > 0 ? "text-xs text-destructive" : "text-xs text-muted-foreground"
                        }
                      >
                        Rounds: {describeRounds(d.rounds)}
                        {d.rounds.over > 0 && ", over allowance"}
                      </span>
                    )}
                    {d.review && d.review !== "sent" && d.review !== "lapsed" && (
                      <span className="text-xs text-muted-foreground">
                        {REVIEW_STATE_LABELS[d.review]}
                      </span>
                    )}
                  </span>
                </TableCell>
                <TableCell>
                  <WaitingOn item={d} />
                </TableCell>
                <TableCell>
                  <DueDate date={d.dueDate} overdue={d.overdue} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <NextSteps client={d.clientNextStep} internal={d.internalNextStep} />
                </TableCell>
                <TableCell className="text-right">
                  <FormDialog
                    title={`Edit ${deliverableTitle(d)}`}
                    trigger="Edit"
                    variant="outline"
                    size="sm"
                    side
                  >
                    {(close) => (
                      <DeliverableForm projectId={projectId} deliverable={d} onSaved={close} />
                    )}
                  </FormDialog>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {archived.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Archived ({archived.length})
          </summary>
          <ul className="mt-2 grid gap-2">
            {archived.map((d) => (
              <li key={d.id} className="flex items-center gap-3">
                <span>{deliverableTitle(d)}</span>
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
    </section>
  );
}
