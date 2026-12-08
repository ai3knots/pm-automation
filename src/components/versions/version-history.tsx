"use client";

import { CircleCheck, type LucideIcon, RotateCcw, Send } from "lucide-react";

import { FormDialog } from "@/components/form-dialog";
import { Section } from "@/components/layout/section";
import { type Tone, ToneBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/dates";
import {
  COVER_CHECKS,
  DECISION_CHANNEL_LABELS,
  REVIEW_KIND_LABELS,
  type ReviewEventDto,
  type ReviewKind,
  type VersionDto,
} from "@/lib/domain";
import { cn } from "@/lib/utils";

import { FileLink } from "./file-link";
import { latestStanding } from "./progress";
import { EditVersionForm } from "./version-forms";

/** How a version ended up, in a word or two. */
const OUTCOME: Partial<Record<ReviewKind, [Tone, LucideIcon, string]>> = {
  returned: ["ours", RotateCcw, "Returned"],
  sent_to_client: ["theirs", Send, "With client"],
  client_approved: ["done", CircleCheck, "Approved"],
  client_changes_requested: ["ours", RotateCcw, "Changes requested"],
};

function ReviewEvent({ event, timeZone }: { event: ReviewEventDto; timeZone: string }) {
  const failed = event.checks ? COVER_CHECKS.filter((c) => !event.checks![c.key]) : [];
  return (
    <li className="flex flex-col gap-0.5 border-l-2 pl-3 text-sm wrap-anywhere">
      <span>
        <span className="font-semibold">{REVIEW_KIND_LABELS[event.kind]}</span>
        {event.channel
          ? `, ${DECISION_CHANNEL_LABELS[event.channel].toLowerCase()} on ${formatDateTime(event.saidAt!, timeZone)}. Recorded`
          : ""}{" "}
        by {event.actorName}
        {event.ownWork && " (their own version)"}, {formatDateTime(event.createdAt, timeZone)}
      </span>
      {event.checks && failed.length === 0 && <span>All 6 cover checks passed.</span>}
      {failed.length > 0 && (
        <span className="text-destructive">
          Approved without: {failed.map((c) => c.label).join("; ")}. Reason: {event.overrideReason}
        </span>
      )}
      {event.comment && <span className="whitespace-pre-wrap">{event.comment}</span>}
    </li>
  );
}

function Version({
  version,
  cancelled,
  timeZone,
}: {
  version: VersionDto;
  cancelled: boolean;
  timeZone: string;
}) {
  const last = latestStanding(version.events);
  const outcome = last && OUTCOME[last.kind];
  return (
    <li
      aria-label={`Version ${version.number}`}
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-3 sm:p-4",
        version.current && "border-primary/40 bg-accent/40",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-heading font-semibold">Version {version.number}</span>
        {version.current && <Badge>Current</Badge>}
        {outcome && (
          <ToneBadge tone={outcome[0]} icon={outcome[1]}>
            {outcome[2]}
          </ToneBadge>
        )}
        {!cancelled && !version.fixed && (
          <span className="ml-auto">
            <FormDialog
              title={`Version ${version.number}`}
              trigger="Edit note and link"
              variant="ghost"
              size="sm"
            >
              {(close) => <EditVersionForm version={version} onSaved={close} />}
            </FormDialog>
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {version.createdByName
          ? `Started by ${version.createdByName}, ${formatDateTime(version.createdAt, timeZone)}`
          : "Recorded before version history was kept"}
      </p>
      <p className="wrap-anywhere whitespace-pre-wrap">
        {version.note ?? <span className="text-muted-foreground">No note.</span>}
      </p>
      {version.fileUrl && <FileLink url={version.fileUrl} />}
      {version.events.length > 0 && (
        <ul aria-label={`Review of version ${version.number}`} className="mt-1 flex flex-col gap-2.5">
          {version.events.map((event) => (
            <ReviewEvent key={event.id} event={event} timeZone={timeZone} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function VersionHistory({
  versions,
  cancelled,
  timeZone,
}: {
  versions: VersionDto[];
  cancelled: boolean;
  timeZone: string;
}) {
  return (
    <Section title="Version history" description={`Staff only. Times are shown in ${timeZone}.`}>
      <ol className="flex flex-col gap-3">
        {versions.map((version) => (
          <Version key={version.id} version={version} cancelled={cancelled} timeZone={timeZone} />
        ))}
      </ol>
    </Section>
  );
}
