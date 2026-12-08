"use client";

import { useQuery } from "@tanstack/react-query";
import { BookOpen, SearchX } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { FormError, SelectField, TextField } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Button } from "@/components/ui/button";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import type { BoardProjectDto } from "@/lib/board";
import { PROJECT_STAGES, PROJECT_STATES, STAGE_LABELS, STATE_LABELS } from "@/lib/domain";

import { ProjectRows } from "./project-rows";

const CLEARED = { q: "", stage: "", state: "", tag: "", sort: "" };

export function ProjectList({
  mine,
  initialProjects,
}: {
  mine: boolean;
  initialProjects: BoardProjectDto[];
}) {
  const { data, error } = useQuery({
    queryKey: ["projects", "board", mine],
    queryFn: () => api<BoardProjectDto[]>(`/board/projects?mine=${mine}`),
    initialData: initialProjects,
  });
  // The filters live in the address, so a filtered list survives reload and Back.
  const params = useSearchParams();
  const filters = {
    q: params.get("q") ?? "",
    stage: params.get("stage") ?? "",
    state: params.get("state") ?? "",
    tag: params.get("tag") ?? "",
    sort: params.get("sort") ?? "",
  };
  const field = (name: keyof typeof filters) => ({
    value: filters[name],
    onChange: (value: string) => setAddress({ [name]: value }),
  });

  const wanted = filters.q.trim().toLowerCase();
  const found = data.filter(
    ({ project }) =>
      (!filters.stage || project.stage === filters.stage) &&
      (!filters.state || project.state === filters.state) &&
      (!filters.tag || project.tags.some((tag) => tag.toLowerCase() === filters.tag)) &&
      (!wanted || `${project.bookTitle} ${project.clientName}`.toLowerCase().includes(wanted)),
  );
  // Every tag in use, once whatever its capitals. One still named in the address stays listed.
  const tags = new Map(data.flatMap(({ project }) => project.tags.map((t) => [t.toLowerCase(), t])));
  if (filters.tag && !tags.has(filters.tag)) tags.set(filters.tag, filters.tag);
  const shown =
    filters.sort === "title"
      ? found.toSorted((a, b) => a.project.bookTitle.localeCompare(b.project.bookTitle))
      : found;

  if (data.length === 0) {
    return (
      <>
        <FormError error={error} />
        <EmptyState
          icon={BookOpen}
          title={mine ? "No projects are yours yet." : "No projects yet."}
          description={
            mine
              ? "They appear here once you are the PM or AM, or own an open piece of client work."
              : "Create the first one with New project."
          }
        />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
        <TextField
          className="col-span-2 lg:col-span-1"
          label="Search books and clients"
          type="search"
          placeholder="Title or client…"
          {...field("q")}
        />
        <SelectField
          label="Stage"
          noneLabel="Any stage"
          options={PROJECT_STAGES.map((value) => ({ value, label: STAGE_LABELS[value] }))}
          {...field("stage")}
        />
        <SelectField
          label="State"
          noneLabel="Any state"
          options={PROJECT_STATES.map((value) => ({ value, label: STATE_LABELS[value] }))}
          {...field("state")}
        />
        <SelectField
          label="Tag"
          noneLabel="Any tag"
          options={[...tags]
            .map(([value, label]) => ({ value, label }))
            .toSorted((a, b) => a.label.localeCompare(b.label))}
          {...field("tag")}
        />
        <SelectField
          label="Order"
          noneLabel="Most urgent first"
          options={[{ value: "title", label: "Book title" }]}
          {...field("sort")}
        />
      </div>
      <FormError error={error} />
      <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
        {shown.length} of {data.length} project{data.length === 1 ? "" : "s"}
      </p>
      {shown.length === 0 ? (
        <EmptyState icon={SearchX} title="Nothing matches those filters.">
          <Button variant="outline" onClick={() => setAddress(CLEARED)}>
            Clear filters
          </Button>
        </EmptyState>
      ) : (
        <ProjectRows projects={shown} />
      )}
    </div>
  );
}
