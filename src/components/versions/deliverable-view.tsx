"use client";

import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";

import { DueDate } from "@/components/due-date";
import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { GuardedLink } from "@/components/layout/guarded-link";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { Stepper } from "@/components/layout/stepper";
import { NextSteps } from "@/components/next-steps";
import { Facts } from "@/components/plans/plan-facts";
import { DeliverableForm } from "@/components/projects/deliverable-form";
import { ProjectTabs } from "@/components/projects/project-heading";
import { RevisionsSection } from "@/components/revisions/revisions-section";
import { DeliverableStatusBadge, ProblemBadge, ToneBadge } from "@/components/status";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import {
  deliverableTitle,
  type ProjectDto,
  type RevisionsDto,
  type StaffDeliverableDto,
  type VersionDto,
} from "@/lib/domain";

import { NextPanel, StartVersionButton } from "./next-panel";
import { startsNewVersionHere, versionPath } from "./progress";
import { VersionHistory } from "./version-history";

export function DeliverableView(props: {
  timeZone: string;
  canReview: boolean;
  initialRevisions: RevisionsDto;
  project: ProjectDto;
  initialDeliverable: StaffDeliverableDto;
  initialVersions: VersionDto[];
}) {
  const { project } = props;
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
  const title = deliverableTitle(d);
  const path = versionPath(d);
  const current = versions.data.find((v) => v.current);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[
          { label: "Projects", href: "/projects" },
          { label: project.bookTitle, href: `/projects/${projectId}` },
          { label: title },
        ]}
        title={title}
        badges={
          <>
            <DeliverableStatusBadge status={d.status} />
            {d.overdue && <ProblemBadge>Overdue</ProblemBadge>}
            {d.archived && <ToneBadge tone="idle">Archived</ToneBadge>}
          </>
        }
        description={
          <>
            For{" "}
            <GuardedLink className="hover:underline" href={`/projects/${projectId}`}>
              {project.bookTitle}
            </GuardedLink>
          </>
        }
        actions={
          !d.archived && (
            <>
              <FormDialog
                title="Edit deliverable"
                trigger="Edit"
                variant="outline"
                icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
                side
              >
                {(close) => <DeliverableForm projectId={projectId} deliverable={d} onSaved={close} />}
              </FormDialog>
              {/* Where it is the next step, the panel below offers it instead. */}
              {!startsNewVersionHere(d, current) && <StartVersionButton deliverable={d} />}
            </>
          )
        }
      >
        <ProjectTabs projectId={projectId} />
      </PageHeader>
      <FormError error={deliverable.error ?? versions.error} />

      {!d.archived && <Stepper label={`Progress of version ${d.version}`} {...path} />}

      <NextPanel
        deliverable={d}
        project={project}
        version={current}
        canReview={props.canReview}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <Section title="Where it stands" className="lg:col-start-2 lg:row-start-1">
          <Facts
            items={[
              ["Status", <DeliverableStatusBadge key="s" status={d.status} />],
              ["Waiting on", <WaitingOn key="w" item={d} />],
              ["Due", <DueDate key="d" date={d.dueDate} overdue={d.overdue} />],
              [
                "Next step",
                <NextSteps key="n" client={d.clientNextStep} internal={d.internalNextStep} />,
              ],
            ]}
          />
        </Section>
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-1">
          {!d.archived && (
            <RevisionsSection
              deliverable={d}
              initialRevisions={props.initialRevisions}
              timeZone={props.timeZone}
            />
          )}
          <VersionHistory versions={versions.data} archived={d.archived} timeZone={props.timeZone} />
        </div>
      </div>
    </div>
  );
}
