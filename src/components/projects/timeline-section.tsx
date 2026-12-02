"use client";

import { FormDialog } from "@/components/form-dialog";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/dates";
import { type TimelineEntryDto, TIMELINE_KIND_LABELS } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { InteractionForm } from "./interaction-form";

export function TimelineSection({
  projectId,
  entries,
  timeZone,
}: {
  projectId: string;
  entries: TimelineEntryDto[];
  timeZone: string;
}) {
  return (
    <section aria-labelledby="timeline-heading" className="grid gap-4">
      <div>
        <h2 id="timeline-heading" className="text-lg font-semibold">
          Timeline
        </h2>
        <p className="text-sm text-muted-foreground">
          Everything, including internal entries. Times are shown in {timeZone}.
        </p>
      </div>
      <div className="rounded-lg border p-4">
        <InteractionForm projectId={projectId} />
      </div>
      {entries.length === 0 ? (
        <p className="text-muted-foreground">Nothing logged yet.</p>
      ) : (
        <ol className="grid divide-y">
          {entries.map((entry) => (
            <li key={entry.id} className="grid gap-1 py-3">
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{formatDateTime(entry.occurredAt, timeZone)}</span>
                <span>· {TIMELINE_KIND_LABELS[entry.kind]}</span>
                <span>· {entry.recordedBy}</span>
                <Badge variant={entry.clientSafe ? "default" : "secondary"}>
                  {entry.clientSafe ? "Client-safe" : "Internal"}
                </Badge>
                {entry.correctsEntryId && <Badge variant="outline">Correction</Badge>}
                {entry.correctedById && <Badge variant="outline">Corrected</Badge>}
              </div>
              <div className="flex items-start justify-between gap-4">
                <p
                  className={cn(
                    "whitespace-pre-wrap",
                    entry.correctedById && "text-muted-foreground line-through",
                  )}
                >
                  {entry.summary}
                </p>
                {!entry.correctedById && (
                  <FormDialog title="Correct entry" trigger="Correct" variant="ghost" size="sm">
                    {(close) => (
                      <InteractionForm projectId={projectId} corrects={entry} onSaved={close} />
                    )}
                  </FormDialog>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
