"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { FormError } from "@/components/form-fields";
import { GuardedLink } from "@/components/layout/guarded-link";
import { Section } from "@/components/layout/section";
import { ProjectHeading } from "@/components/projects/project-heading";
import { BriefStatusBadge, ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { BRIEF_FIELDS } from "@/lib/brief-fields";
import { answeredCount, missingAnswers, nextBriefStep } from "@/lib/brief-progress";
import { formatDate } from "@/lib/dates";
import type { ProjectDto } from "@/lib/domain";
import { BRIEF_TYPES, BRIEF_TYPE_LABELS, type BriefType } from "@/lib/intake";
import type { BookDetailsDto, BriefDto } from "@/lib/intake-types";

import { BookDetailsForm } from "./book-details-form";
import { BriefFillButton, BriefStatusButton, BriefStepButton } from "./brief-actions";

const SHORT: Record<BriefType, string> = {
  editing_proofreading: "editing",
  formatting_publishing: "formatting",
  cover_design: "cover",
  illustration: "illustrations",
};

function BriefRow({
  projectId,
  type,
  brief,
  onFilled,
}: {
  projectId: string;
  type: BriefType;
  brief?: BriefDto;
  onFilled: (fields: string[]) => void;
}) {
  const title = BRIEF_TYPE_LABELS[type];
  const answered = answeredCount(type, brief?.answers);
  const missing = missingAnswers(type, brief?.answers).length;
  // Every tracked brief has at most one suggested step.
  const step = nextBriefStep(type, brief);
  const returned = brief?.status === "submitted" || brief?.status === "needs_information";
  const answers = (label: string, variant: "default" | "outline") => (
    <Button asChild size="sm" variant={variant}>
      <GuardedLink href={`/projects/${projectId}/briefs/${type}`}>{label}</GuardedLink>
    </Button>
  );

  return (
    <li
      aria-label={title}
      className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between lg:gap-6"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-heading font-semibold">{title}</h3>
          {brief ? (
            <BriefStatusBadge status={brief.status} />
          ) : (
            <ToneBadge tone="idle">Not tracked</ToneBadge>
          )}
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
          {brief?.sentOn && <span>Sent {formatDate(brief.sentOn)}</span>}
          {brief?.submittedOn && <span>Submitted {formatDate(brief.submittedOn)}</span>}
          <span>
            {answered} of {BRIEF_FIELDS[type].length} answered
          </span>
          {returned && missing > 0 && (
            <span className="text-destructive">
              {missing} needed answer{missing === 1 ? "" : "s"} missing
            </span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {step?.kind === "answers" ? (
          answers(step.label, "default")
        ) : (
          <>
            <BriefStepButton
              projectId={projectId}
              type={type}
              brief={brief}
              step={step}
              onFilled={onFilled}
            />
            {answers("Answers", "outline")}
          </>
        )}
        {answered > 0 && step?.kind !== "fill" && (
          <BriefFillButton
            projectId={projectId}
            type={type}
            onFilled={onFilled}
            variant="ghost"
            size="sm"
          />
        )}
        <BriefStatusButton projectId={projectId} type={type} brief={brief} variant="ghost" size="sm" />
      </div>
    </li>
  );
}

export function BriefsView({
  initialProject,
  initialBriefs,
  initialDetails,
}: {
  initialProject: ProjectDto;
  initialBriefs: BriefDto[];
  initialDetails: BookDetailsDto | null;
}) {
  const { id } = initialProject;
  const project = useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<ProjectDto>(`/projects/${id}`),
    initialData: initialProject,
  });
  const briefs = useQuery({
    queryKey: ["projects", id, "briefs"],
    queryFn: () => api<BriefDto[]>(`/projects/${id}/briefs`),
    initialData: initialBriefs,
  });
  const details = useQuery({
    queryKey: ["projects", id, "book-details"],
    queryFn: () => api<BookDetailsDto | null>(`/projects/${id}/book-details`),
    initialData: initialDetails,
  });
  // The book details a brief has just filled, pointed out until the next fill.
  const [filled, setFilled] = useState<string[]>([]);
  const find = (type: BriefType) => briefs.data.find((b) => b.type === type);
  const withAnswers = BRIEF_TYPES.filter((type) => answeredCount(type, find(type)?.answers) > 0);

  return (
    <div className="flex flex-col gap-6">
      <ProjectHeading project={project.data} />
      <FormError error={project.error ?? briefs.error ?? details.error} />

      <Section title="Client briefs">
        <ul className="divide-y">
          {BRIEF_TYPES.map((type) => (
            <BriefRow key={type} projectId={id} type={type} brief={find(type)} onFilled={setFilled} />
          ))}
        </ul>
      </Section>

      <Section
        title="Book details"
        description={`The confirmed facts, even where several briefs ask. Title (${project.data.bookTitle}) and genre (${project.data.genre ?? "not confirmed"}) are changed with Edit project on the Overview tab.`}
        actions={withAnswers.map((type) => (
          <BriefFillButton
            key={type}
            projectId={id}
            type={type}
            trigger={`Copy from ${SHORT[type]} brief`}
            onFilled={setFilled}
            variant="outline"
            size="sm"
          />
        ))}
      >
        <BookDetailsForm projectId={id} details={details.data} filled={filled} />
      </Section>
    </div>
  );
}
