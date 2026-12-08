"use client";

import { useQuery } from "@tanstack/react-query";

import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectTabs } from "@/components/projects/project-heading";
import { api } from "@/lib/api";
import type { ProjectDto } from "@/lib/domain";
import { BRIEF_TYPE_LABELS, type BriefType } from "@/lib/intake";
import type { BriefDto } from "@/lib/intake-types";

import { BriefAnswersForm } from "./brief-answers-form";
import { FormResponsePanel } from "./form-response-panel";

/** One brief's answers, on a page of its own. */
export function BriefPage({
  project,
  type,
  initialBriefs,
}: {
  project: ProjectDto;
  type: BriefType;
  initialBriefs: BriefDto[];
}) {
  const { id } = project;
  const briefs = useQuery({
    queryKey: ["projects", id, "briefs"],
    queryFn: () => api<BriefDto[]>(`/projects/${id}/briefs`),
    initialData: initialBriefs,
  });
  const title = BRIEF_TYPE_LABELS[type];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[
          { label: "Projects", href: "/projects" },
          { label: project.bookTitle, href: `/projects/${id}` },
          { label: "Briefs & book", href: `/projects/${id}/briefs` },
          { label: title },
        ]}
        title={title}
        description={`Answers for ${project.bookTitle}`}
      >
        <ProjectTabs projectId={id} />
      </PageHeader>
      <FormError error={briefs.error} />
      <FormResponsePanel projectId={id} type={type} />
      <BriefAnswersForm projectId={id} type={type} brief={briefs.data.find((b) => b.type === type)} />
    </div>
  );
}
