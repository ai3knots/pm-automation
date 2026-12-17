"use client";

import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { BriefingSection } from "@/components/ai/briefing-view";
import { AgentPreviewSection } from "@/components/health/agent-preview";
import type { BriefingDto } from "@/lib/ai-briefing";
import { HealthSection } from "@/components/health/health-section";
import { useHealth } from "@/components/health/pitch-banner";
import { Section } from "@/components/layout/section";
import { Stepper } from "@/components/layout/stepper";
import type { Tone } from "@/components/status";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import {
  type CardOptionsDto,
  PROJECT_STAGES,
  type ProjectDto,
  type ProjectEmailDto,
  type ProjectStatusDto,
  STAGE_LABELS,
  STATE_LABELS,
  type ClientWorkDto,
  type TaskDto,
  type TimelineEntryDto,
} from "@/lib/domain";
import type { HealthDto } from "@/lib/health";
import { isClosedStage } from "@/lib/task-board";

import { ClientWorkSection } from "./client-work-section";
import { EmailClientDialog } from "./email-client-dialog";
import { ProjectForm } from "./project-form";
import { ProjectHeading } from "./project-heading";
import { ProjectRecord } from "./project-record";
import { Bottleneck, PackageSummary } from "./project-summary";
import { SetupChecklist } from "./setup-checklist";
import { TimelineSection } from "./timeline-section";

const STAGE_STEPS = PROJECT_STAGES.map((stage) => STAGE_LABELS[stage]);

function stageTone({ stage, state }: ProjectDto): Tone {
  if (state === "completed" || stage === "published") return "done";
  return state === "active" ? "ours" : "idle";
}

/** The status view: where is this book, and what happens next? */
function EmailViewerDialog({ projectId, timeZone }: { projectId: string; timeZone: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const emailId = searchParams.get("email");
  const email = useQuery({
    queryKey: ["projects", projectId, "email", emailId],
    queryFn: () => api<ProjectEmailDto>(`/projects/${projectId}/emails/${emailId}`),
    enabled: !!emailId,
  });

  if (!emailId) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          const next = new URLSearchParams(searchParams.toString());
          next.delete("email");
          const qs = next.toString();
          router.replace(qs ? `/projects/${projectId}?${qs}` : `/projects/${projectId}`, {
            scroll: false,
          });
        }
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto overscroll-contain sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {email.data?.subject || "Client email"}
          </DialogTitle>
          {email.data && (
            <DialogDescription>
              {email.data.direction === "from_client" ? "From client" : "To client"} ·{" "}
              {email.data.address} · {formatDateTime(email.data.occurredAt, timeZone)}
              {email.data.direction === "from_client" && email.data.verified === false && (
                <> · Sender not verified</>
              )}
            </DialogDescription>
          )}
        </DialogHeader>
        {email.error ? (
          <FormError error={email.error} />
        ) : !email.data ? (
          <Skeleton className="h-32 w-full" />
        ) : (
          <div className="rounded-lg border bg-muted/20 p-3 text-sm wrap-anywhere whitespace-pre-wrap">
            {email.data.body || "No body recorded."}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ProjectDetail(props: {
  selfId: string;
  initialProject: ProjectDto;
  initialStatus: ProjectStatusDto;
  initialWork: ClientWorkDto[];
  initialTasks: TaskDto[];
  cardOptions: CardOptionsDto;
  initialTimeline: TimelineEntryDto[];
  initialHealth: HealthDto;
  briefing: BriefingDto | null;
  handoffConfirmed: boolean;
}) {
  const { id } = props.initialProject;
  // The whole record. Status carries only what may be read to a client.
  const record = useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<ProjectDto>(`/projects/${id}`),
    initialData: props.initialProject,
  });
  const status = useQuery({
    queryKey: ["projects", id, "status"],
    queryFn: () => api<ProjectStatusDto>(`/projects/${id}/status`),
    initialData: props.initialStatus,
  });
  const work = useQuery({
    queryKey: ["projects", id, "client-work"],
    queryFn: () => api<ClientWorkDto[]>(`/projects/${id}/client-work`),
    initialData: props.initialWork,
  });
  const tasks = useQuery({
    queryKey: ["projects", id, "tasks"],
    queryFn: () => api<TaskDto[]>(`/projects/${id}/tasks`),
    initialData: props.initialTasks,
  });
  const cardOptions = useQuery({
    queryKey: ["projects", id, "card-options"],
    queryFn: () => api<CardOptionsDto>(`/projects/${id}/card-options`),
    initialData: props.cardOptions,
  });
  const timeline = useQuery({
    queryKey: ["projects", id, "timeline"],
    queryFn: () => api<TimelineEntryDto[]>(`/projects/${id}/timeline`),
    initialData: props.initialTimeline,
  });
  const health = useHealth(id, props.initialHealth);
  const { plans, bottleneck, lastUpdatedAt, timeZone } = status.data;
  const project = record.data;
  const internalTasks = tasks.data.filter((task) => !task.client);
  const openInternalCount = internalTasks.filter((task) => !isClosedStage(task.stage)).length;
  const waiting = status.data.clientWork.filter(
    (d) => d.status !== "approved" && d.waitingOn !== "nobody",
  ).length;

  return (
    <div className="flex flex-col gap-6">
      <Suspense fallback={null}>
        <EmailViewerDialog projectId={id} timeZone={timeZone} />
      </Suspense>
      <ProjectHeading
        project={project}
        actions={
          <>
            <EmailClientDialog
              trigger="Email the client"
              size="sm"
              projectId={id}
              bookTitle={project.bookTitle}
            />
            <FormDialog
              title="Edit project"
              variant="outline"
              size="sm"
              icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
              side
            >
              {(close) => (
                <ProjectForm project={project} hasPlans={plans.length > 0} onSaved={close} />
              )}
            </FormDialog>
          </>
        }
      />
      <FormError
        error={
          record.error ??
          status.error ??
          work.error ??
          tasks.error ??
          timeline.error ??
          health.error
        }
      />

      <div className="flex flex-col gap-4">
        <Stepper
          label="Stage of the project"
          steps={STAGE_STEPS}
          current={PROJECT_STAGES.indexOf(project.stage)}
          tone={stageTone(project)}
        />
        <dl className="grid grid-cols-2 gap-x-10 gap-y-3 text-sm sm:flex sm:flex-wrap">
          {[
            ["State", STATE_LABELS[project.state]],
            ["Genre", project.genre ?? "Not recorded"],
            ["Project Manager", project.pmName ?? "Not assigned"],
            ["Account Manager", project.amName ?? "Not assigned"],
            ...(project.additionalAms.length > 0
              ? [["Also managing the account", project.additionalAms.map((a) => a.name).join(", ")]]
              : []),
            ["Last updated", formatDateTime(lastUpdatedAt, timeZone)],
          ].map(([term, value]) => (
            <div key={term} className="min-w-0">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <SetupChecklist
        project={project}
        hasPackage={plans.length > 0 || project.package !== null}
        hasClientWork={work.data.length > 0}
        handoffConfirmed={props.handoffConfirmed}
      />

      {/* The work on the left, what surrounds it on the right. On a phone it all
          stacks in this order: bottleneck, client work, the rest, timeline. */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_auto_1fr]">
        <Bottleneck
          bottleneck={bottleneck}
          others={Math.max(waiting - 1, 0)}
          className="lg:col-start-1"
        />
        <div className="min-w-0 lg:col-start-1">
          <ClientWorkSection
            projectId={id}
            selfId={props.selfId}
            options={cardOptions.data}
            items={work.data}
            tasks={tasks.data}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <BriefingSection briefing={props.briefing} timeZone={timeZone} />
          <HealthSection projectId={id} health={health.data!} timeZone={timeZone} />
          <ProjectRecord project={project} />
          <PackageSummary project={status.data.project} plans={plans} />
          <Section
            title="Internal tasks"
            description="Never part of what a client hears."
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={`/projects/${id}/tasks`}>Open the board</Link>
              </Button>
            }
          >
            <p className="text-sm text-muted-foreground tabular-nums">
              {internalTasks.length === 0
                ? "No internal tasks yet."
                : `${openInternalCount} open · ${internalTasks.length} total`}
            </p>
          </Section>
          <Section
            title="Files"
            description="Client uploads, form files, and card attachments."
            actions={
              <Button asChild variant="outline" size="sm">
                <Link href={`/projects/${id}/files`}>View all files</Link>
              </Button>
            }
          >
            <p className="text-sm text-muted-foreground">
              Browse everything sent by the client or attached to cards.
            </p>
          </Section>
          <AgentPreviewSection projectId={id} clientId={project.clientId} />
        </div>
        <TimelineSection
          projectId={id}
          entries={timeline.data}
          timeZone={timeZone}
          className="lg:col-start-1"
        />
      </div>
    </div>
  );
}
