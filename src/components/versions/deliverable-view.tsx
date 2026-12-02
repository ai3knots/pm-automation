"use client";

import { useQuery } from "@tanstack/react-query";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { NextSteps } from "@/components/next-steps";
import { Facts } from "@/components/plans/plan-facts";
import { DeliverableForm } from "@/components/projects/deliverable-form";
import { ProjectHeading } from "@/components/projects/project-heading";
import { Badge } from "@/components/ui/badge";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import {
  COVER_CHECKS,
  DECISION_CHANNEL_LABELS,
  DELIVERABLE_STATUS_LABELS,
  deliverableTitle,
  type ProjectDto,
  REVIEW_KIND_LABELS,
  type ReviewEventDto,
  type RevisionsDto,
  type StaffDeliverableDto,
  type VersionDto,
} from "@/lib/domain";

import { RevisionsSection } from "@/components/revisions/revisions-section";

import { ReviewPanel } from "./review-panel";
import { EditVersionForm, NewVersionForm } from "./version-forms";

function ReviewEvent({ event, timeZone }: { event: ReviewEventDto; timeZone: string }) {
  const failed = event.checks ? COVER_CHECKS.filter((c) => !event.checks![c.key]) : [];
  return (
    <li className="grid gap-0.5 border-l-2 pl-3 text-sm">
      <span>
        <span className="font-medium">{REVIEW_KIND_LABELS[event.kind]}</span>
        {event.channel
          ? `, ${DECISION_CHANNEL_LABELS[event.channel].toLowerCase()} on ${formatDateTime(event.saidAt!, timeZone)}. Recorded`
          : ""}{" "}
        by {event.actorName}
        {event.ownWork && " (their own version)"}, {formatDateTime(event.createdAt, timeZone)}
      </span>
      {event.checks && failed.length === 0 && <span>All six cover checks passed.</span>}
      {failed.length > 0 && (
        <span className="text-destructive">
          Approved without: {failed.map((c) => c.label).join("; ")}. Reason: {event.overrideReason}
        </span>
      )}
      {event.comment && <span className="whitespace-pre-wrap">{event.comment}</span>}
    </li>
  );
}

export function DeliverableView(props: {
  timeZone: string;
  canReview: boolean;
  initialRevisions: RevisionsDto;
  project: ProjectDto;
  initialDeliverable: StaffDeliverableDto;
  initialVersions: VersionDto[];
}) {
  const { id, projectId } = props.initialDeliverable;
  const deliverable = useQuery({
    queryKey: ["projects", projectId, "deliverable", id],
    queryFn: () => api<StaffDeliverableDto>(`/deliverables/${id}`),
    initialData: props.initialDeliverable,
  });
  const versions = useQuery({
    queryKey: ["projects", projectId, "versions", id],
    queryFn: () => api<VersionDto[]>(`/deliverables/${id}/versions`),
    initialData: props.initialVersions,
  });
  const d = deliverable.data;

  return (
    <div className="grid gap-6">
      <ProjectHeading project={props.project} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          {deliverableTitle(d)}
          {d.archived && <Badge variant="secondary">Archived</Badge>}
        </h2>
        {!d.archived && (
          <span className="flex gap-2">
            <FormDialog title="Edit deliverable" trigger="Edit" variant="outline">
              {(close) => (
                <DeliverableForm projectId={projectId} deliverable={d} onSaved={close} />
              )}
            </FormDialog>
            <FormDialog title="Start new version">
              {(close) => (
                <NewVersionForm
                  deliverableId={id}
                  number={d.version + 1}
                  keep={d.review === "returned" ? d : undefined}
                  onSaved={close}
                />
              )}
            </FormDialog>
          </span>
        )}
      </div>
      <FormError error={deliverable.error ?? versions.error} />
      <Facts
        items={[
          ["Status", DELIVERABLE_STATUS_LABELS[d.status]],
          ["Waiting on", <WaitingOn key="w" item={d} />],
          ["Due", <DueDate key="d" date={d.dueDate} overdue={d.overdue} />],
          ["Next step", <NextSteps key="n" client={d.clientNextStep} internal={d.internalNextStep} />],
        ]}
      />

      {!d.archived && <ReviewPanel deliverable={d} canReview={props.canReview} />}

      {!d.archived && (
        <RevisionsSection
          deliverable={d}
          initialRevisions={props.initialRevisions}
          timeZone={props.timeZone}
        />
      )}

      <section aria-labelledby="versions-heading" className="grid gap-3">
        <div>
          <h3 id="versions-heading" className="font-semibold">
            Version history
          </h3>
          <p className="text-sm text-muted-foreground">
            Staff only. Times are shown in {props.timeZone}.
          </p>
        </div>
        <ol className="grid divide-y">
          {versions.data.map((version) => (
            <li key={version.id} aria-label={`Version ${version.number}`} className="grid gap-1 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Version {version.number}</span>
                {version.current && <Badge>Current</Badge>}
                <span className="text-sm text-muted-foreground">
                  {version.createdByName
                    ? `Started by ${version.createdByName}, ${formatDateTime(version.createdAt, props.timeZone)}`
                    : "Recorded before version history was kept"}
                </span>
                {!d.archived && !version.fixed && (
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
              <p className="whitespace-pre-wrap">
                {version.note ?? <span className="text-muted-foreground">No note.</span>}
              </p>
              {version.fileUrl && (
                <a
                  className="text-sm break-all underline"
                  href={version.fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {version.fileUrl}
                </a>
              )}
              {version.events.length > 0 && (
                <ul aria-label={`Review of version ${version.number}`} className="mt-1 grid gap-2">
                  {version.events.map((event) => (
                    <ReviewEvent key={event.id} event={event} timeZone={props.timeZone} />
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
