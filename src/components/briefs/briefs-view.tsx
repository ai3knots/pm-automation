"use client";

import { useQuery } from "@tanstack/react-query";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ProjectHeading } from "@/components/projects/project-heading";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import { BRIEF_FIELDS } from "@/lib/brief-fields";
import { formatDate } from "@/lib/dates";
import type { ProjectDto } from "@/lib/domain";
import { BRIEF_STATUS_LABELS, BRIEF_TYPES, BRIEF_TYPE_LABELS } from "@/lib/intake";
import type { BookDetailsDto, BriefDto } from "@/lib/intake-types";

import { BookDetailsForm } from "./book-details-form";
import { BriefAnswersForm } from "./brief-answers-form";
import { BriefFillPanel } from "./brief-fill-panel";
import { BriefStatusForm } from "./brief-status-form";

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

  return (
    <div className="grid gap-8">
      <ProjectHeading project={project.data} />
      <FormError error={project.error ?? briefs.error ?? details.error} />

      <section aria-labelledby="briefs-heading" className="grid gap-3">
        <h2 id="briefs-heading" className="text-lg font-semibold">
          Client briefs
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Brief</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Sent</TableHead>
              <TableHead>Submitted</TableHead>
              <TableHead>Answers</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {BRIEF_TYPES.map((type) => {
              const brief = briefs.data.find((b) => b.type === type);
              const title = BRIEF_TYPE_LABELS[type];
              const answered = Object.keys(brief?.answers ?? {}).length;
              const date = (value?: string | null) => (value ? formatDate(value) : "—");
              return (
                <TableRow key={type}>
                  <TableCell className="font-medium whitespace-normal">{title}</TableCell>
                  <TableCell>
                    {brief ? (
                      <Badge variant={brief.status === "accepted" ? "default" : "secondary"}>
                        {BRIEF_STATUS_LABELS[brief.status]}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">Not tracked</span>
                    )}
                  </TableCell>
                  <TableCell>{date(brief?.sentOn)}</TableCell>
                  <TableCell>{date(brief?.submittedOn)}</TableCell>
                  <TableCell>
                    {answered} of {BRIEF_FIELDS[type].length}
                  </TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-2">
                      <FormDialog
                        title={`Status: ${title}`}
                        trigger="Status"
                        variant="outline"
                        size="sm"
                      >
                        {(close) => (
                          <BriefStatusForm projectId={id} type={type} brief={brief} onSaved={close} />
                        )}
                      </FormDialog>
                      {answered > 0 && (
                        <FormDialog
                          title={`Fill book details from the ${title}`}
                          trigger="Fill details"
                          variant="outline"
                          size="sm"
                        >
                          {(close) => <BriefFillPanel projectId={id} type={type} onDone={close} />}
                        </FormDialog>
                      )}
                      <FormDialog
                        title={`Answers: ${title}`}
                        trigger="Answers"
                        variant="outline"
                        size="sm"
                      >
                        {(close) => (
                          <BriefAnswersForm projectId={id} type={type} brief={brief} onSaved={close} />
                        )}
                      </FormDialog>
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </section>

      <section aria-labelledby="book-heading" className="grid gap-3">
        <div>
          <h2 id="book-heading" className="text-lg font-semibold">
            Book details
          </h2>
          <p className="text-sm text-muted-foreground">
            The confirmed facts, even where several briefs ask. Title ({project.data.bookTitle}) and
            genre ({project.data.genre ?? "not confirmed"}) are changed with Edit project on the
            Overview tab.
          </p>
        </div>
        <BookDetailsForm projectId={id} details={details.data} />
      </section>
    </div>
  );
}
