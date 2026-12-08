"use client";

import { useQuery } from "@tanstack/react-query";

import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Stepper } from "@/components/layout/stepper";
import { Facts } from "@/components/plans/plan-facts";
import { RevisionsSection } from "@/components/revisions/revisions-section";
import { ClientStatusBadge } from "@/components/status";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import type {
  ProjectDto,
  RevisionsDto,
  ClientWorkDto,
  TaskDto,
  VersionDto,
} from "@/lib/domain";

import { NextPanel, StartVersionButton } from "./next-panel";
import { startsNewVersionHere, versionPath } from "./progress";
import { VersionHistory } from "./version-history";

export type ClientPanelData = {
  project: ProjectDto;
  work: ClientWorkDto;
  versions: VersionDto[];
  revisions: RevisionsDto;
  canReview: boolean;
  timeZone: string;
};

/** What a client-facing card adds: the next action, its versions and its revision rounds. */
export function ClientPanel({ task, initial }: { task: TaskDto; initial: ClientPanelData }) {
  const { id, projectId } = task;
  const work = useQuery({
    queryKey: ["projects", projectId, "client", id],
    queryFn: () => api<ClientWorkDto>(`/tasks/${id}/client`),
    initialData: initial.work,
  });
  const versions = useQuery({
    queryKey: ["projects", projectId, "versions", id],
    queryFn: () => api<VersionDto[]>(`/tasks/${id}/versions`),
    initialData: initial.versions,
  });
  const d = work.data;
  const current = versions.data.find((v) => v.current);

  return (
    <div role="group" aria-label="Client work" className="flex flex-col gap-4">
      <FormError error={work.error ?? versions.error} />
      {!d.cancelled && <Stepper label={`Progress of version ${d.version}`} {...versionPath(d)} />}

      <NextPanel
        work={d}
        project={initial.project}
        version={current}
        canReview={initial.canReview}
        stage={task.stage}
        resumeStage={task.client?.resumeStage ?? null}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {!d.cancelled && (
            <RevisionsSection
              work={d}
              initialRevisions={initial.revisions}
              timeZone={initial.timeZone}
            />
          )}
          <VersionHistory versions={versions.data} cancelled={d.cancelled} timeZone={initial.timeZone} />
        </div>
        <Section
          title="What the client is told"
          // Where it is the next step, the panel above offers it instead.
          actions={
            !d.cancelled &&
            !startsNewVersionHere(d, current) && <StartVersionButton work={d} />
          }
        >
          <Facts
            items={[
              ["Status", <ClientStatusBadge key="s" status={d.status} />],
              ["Waiting on", <WaitingOn key="w" item={d} />],
              ["Due", <DueDate key="d" date={d.dueDate} overdue={d.overdue} />],
              [
                "Next step",
                d.clientNextStep ?? (
                  <span key="n" className="text-muted-foreground">
                    Not set
                  </span>
                ),
              ],
            ]}
          />
        </Section>
      </div>
    </div>
  );
}
