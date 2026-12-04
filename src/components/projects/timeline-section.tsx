"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { FormDialog } from "@/components/form-dialog";
import { Section } from "@/components/layout/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/dates";
import { type TimelineEntryDto, TIMELINE_KIND_LABELS } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { InteractionForm } from "./interaction-form";

/** How many entries show before asking for the rest. */
const RECENT = 15;

export function TimelineSection({
  projectId,
  entries,
  timeZone,
  className,
}: {
  projectId: string;
  entries: TimelineEntryDto[];
  timeZone: string;
  className?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, RECENT);

  return (
    <Section
      title="Timeline"
      description={`Everything, including internal entries. Times are shown in ${timeZone}.`}
      className={className}
      actions={
        <Button
          variant="outline"
          size="sm"
          aria-expanded={adding}
          onClick={() => setAdding((was) => !was)}
        >
          {!adding && <Plus data-icon="inline-start" aria-hidden="true" />}
          {adding ? "Close" : "Log an interaction"}
        </Button>
      }
    >
      {/* Hidden rather than removed, so closing it keeps what was typed. */}
      <div hidden={!adding} className="rounded-lg border bg-background p-3 sm:p-4">
        <InteractionForm projectId={projectId} />
      </div>
      {entries.length === 0 ? (
        <p className="text-muted-foreground">Nothing logged yet.</p>
      ) : (
        <ol className="divide-y">
          {shown.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="tabular-nums">{formatDateTime(entry.occurredAt, timeZone)}</span>
                <span>{TIMELINE_KIND_LABELS[entry.kind]}</span>
                <span>{entry.recordedBy}</span>
                <Badge variant={entry.clientSafe ? "default" : "secondary"}>
                  {entry.clientSafe ? "Client-safe" : "Internal"}
                </Badge>
                {entry.correctsEntryId && <Badge variant="outline">Correction</Badge>}
                {entry.correctedById && <Badge variant="outline">Corrected</Badge>}
                {entry.taskId && (
                  <Link
                    href={`/projects/${projectId}/tasks/${entry.taskId}`}
                    className="text-primary hover:underline"
                    aria-label={`Open the card for: ${entry.summary}`}
                  >
                    Open card
                  </Link>
                )}
              </div>
              <div className="flex items-start justify-between gap-3">
                <p
                  className={cn(
                    "min-w-0 wrap-anywhere whitespace-pre-wrap",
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
      {entries.length > RECENT && (
        <Button variant="ghost" className="self-start" onClick={() => setAll((was) => !was)}>
          {all ? "Show recent entries only" : `Show all ${entries.length} entries`}
        </Button>
      )}
    </Section>
  );
}
