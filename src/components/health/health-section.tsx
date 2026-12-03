"use client";

import { Plus } from "lucide-react";

import { FormDialog } from "@/components/form-dialog";
import { Section } from "@/components/layout/section";
import { HealthBadge, ProblemBadge, ToneBadge } from "@/components/status";
import { formatDateTime } from "@/lib/dates";
import {
  CHECKPOINT_LABELS,
  type ConcernDto,
  HEALTH_LABELS,
  HEALTH_MEANINGS,
  type HealthDto,
  type HealthEventDto,
} from "@/lib/health";

import { ConcernForm, RatingForm, ReopenButton, ResolveForm } from "./concern-forms";

function OpenConcern({ concern, timeZone }: { concern: ConcernDto; timeZone: string }) {
  return (
    <li className="flex flex-col items-start gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        {concern.severity === "major" ? (
          <ProblemBadge>Major concern</ProblemBadge>
        ) : (
          <ToneBadge tone="theirs">Minor concern</ToneBadge>
        )}
      </div>
      <p className="font-semibold wrap-anywhere whitespace-pre-wrap">{concern.summary}</p>
      <p className="text-xs wrap-anywhere text-muted-foreground">
        {concern.ownerName ? `With ${concern.ownerName}. ` : "Nobody is dealing with it. "}
        Raised by {concern.raisedBy}, {formatDateTime(concern.createdAt, timeZone)}.
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <FormDialog title="Resolve concern" trigger="Resolve" variant="outline" size="sm">
          {(close) => <ResolveForm concern={concern} onSaved={close} />}
        </FormDialog>
        <FormDialog title="Edit concern" trigger="Edit" variant="ghost" size="sm">
          {(close) => (
            <ConcernForm projectId={concern.projectId} concern={concern} onSaved={close} />
          )}
        </FormDialog>
      </div>
    </li>
  );
}

function ratingLine(event: HealthEventDto, timeZone: string) {
  const when = event.checkpoint ? `, ${CHECKPOINT_LABELS[event.checkpoint].toLowerCase()}` : "";
  return `${HEALTH_LABELS[event.rating]}${when}, by ${event.recordedBy}, ${formatDateTime(event.createdAt, timeZone)}`;
}

/** How this client relationship stands on this book, and what is troubling it. */
export function HealthSection({
  projectId,
  health,
  timeZone,
}: {
  projectId: string;
  health: HealthDto;
  timeZone: string;
}) {
  const { rating, recorded, concerns, history } = health;
  const open = concerns.filter((c) => c.status === "open");
  const resolved = concerns.filter((c) => c.status === "resolved");

  return (
    <Section
      title="Client health"
      description="Internal. Never part of what a client hears."
      actions={
        <>
          <FormDialog title="Rate health" trigger="Rate" variant="outline" size="sm">
            {(close) => <RatingForm projectId={projectId} onSaved={close} />}
          </FormDialog>
          <FormDialog
            title="Raise a concern"
            variant="outline"
            size="sm"
            icon={<Plus data-icon="inline-start" aria-hidden="true" />}
          >
            {(close) => <ConcernForm projectId={projectId} onSaved={close} />}
          </FormDialog>
        </>
      }
    >
      <div className="flex flex-col items-start gap-1.5 text-sm">
        <HealthBadge rating={rating} />
        {rating && <p>{HEALTH_MEANINGS[rating]}.</p>}
        {rating && rating !== recorded?.rating && <p>Held there by an open concern.</p>}
        {recorded ? (
          <p className="text-muted-foreground wrap-anywhere">
            Last rated {ratingLine(recorded, timeZone)}: {recorded.reason}
          </p>
        ) : (
          <p className="text-muted-foreground">Nobody has rated this relationship yet.</p>
        )}
      </div>
      {open.length === 0 ? (
        <p className="border-t pt-3 text-sm text-muted-foreground">No open concerns.</p>
      ) : (
        <ul aria-label="Open concerns" className="divide-y border-t pt-3 text-sm">
          {open.map((concern) => (
            <OpenConcern key={concern.id} concern={concern} timeZone={timeZone} />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Resolved concerns ({resolved.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-3">
            {resolved.map((concern) => (
              <li key={concern.id} className="flex flex-col items-start gap-1">
                <span className="wrap-anywhere">{concern.summary}</span>
                <span className="text-xs wrap-anywhere text-muted-foreground">
                  Resolved by {concern.resolvedBy}
                  {concern.resolvedAt && `, ${formatDateTime(concern.resolvedAt, timeZone)}`}:{" "}
                  {concern.resolution}
                </span>
                <ReopenButton concern={concern} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {history.length > 1 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Rating history ({history.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {history.map((event) => (
              <li key={event.id} className="wrap-anywhere">
                {ratingLine(event, timeZone)}: {event.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  );
}
