"use client";

import { FormDialog } from "@/components/form-dialog";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate } from "@/lib/dates";
import {
  type DeliverableDto,
  DELIVERABLE_STATUS_LABELS,
  DELIVERABLE_TYPE_LABELS,
  WAITING_ON_LABELS,
} from "@/lib/domain";

import { DeliverableForm } from "./deliverable-form";

export function DeliverablesSection({
  projectId,
  deliverables,
}: {
  projectId: string;
  deliverables: DeliverableDto[];
}) {
  return (
    <section aria-labelledby="deliverables-heading" className="grid gap-3">
      <div className="flex items-center justify-between">
        <h2 id="deliverables-heading" className="text-lg font-semibold">
          Deliverables
        </h2>
        <FormDialog title="Add deliverable" size="sm">
          {(close) => <DeliverableForm projectId={projectId} onSaved={close} />}
        </FormDialog>
      </div>
      {deliverables.length === 0 ? (
        <p className="text-muted-foreground">No deliverables yet.</p>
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
            {deliverables.map((d) => {
              const title = `${DELIVERABLE_TYPE_LABELS[d.type]} v${d.version}`;
              return (
                <TableRow key={d.id}>
                  <TableCell className="font-medium">{title}</TableCell>
                  <TableCell>{DELIVERABLE_STATUS_LABELS[d.status]}</TableCell>
                  <TableCell>{WAITING_ON_LABELS[d.waitingOn]}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      {d.dueDate ? formatDate(d.dueDate) : "Not confirmed"}
                      {d.overdue && <Badge variant="destructive">Overdue</Badge>}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal">{d.nextStep ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <FormDialog title={`Edit ${title}`} trigger="Edit" variant="outline" size="sm">
                      {(close) => (
                        <DeliverableForm projectId={projectId} deliverable={d} onSaved={close} />
                      )}
                    </FormDialog>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
