"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { DueDate } from "@/components/due-date";
import { CheckField, FormError } from "@/components/form-fields";
import { HealthBadge, ProjectStateBadge } from "@/components/status";
import { WaitingOn } from "@/components/waiting-on";
import { api } from "@/lib/api";
import { type BoardProjectDto, nothingWaits } from "@/lib/board";
import { workTitle, PROJECT_STAGES, type ProjectStage, STAGE_LABELS } from "@/lib/domain";

import { BoardSkeleton } from "./board-skeleton";
import { type Column, Kanban } from "./kanban";

const COLUMNS: Column<ProjectStage>[] = PROJECT_STAGES.map((stage) => ({
  id: stage,
  label: STAGE_LABELS[stage],
  marker: stage === "published" ? "bg-done" : "bg-foreground/45",
}));

type Change = { id: string; title: string; from: ProjectStage; to: ProjectStage; undo?: boolean };

function Card({ card }: { card: BoardProjectDto }) {
  const { project, bottleneck, waiting, health } = card;
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <Link
          href={`/projects/${project.id}`}
          className="font-heading font-semibold wrap-anywhere hover:underline"
        >
          {project.bookTitle}
        </Link>
        {project.clientName && (
          <span className="text-xs wrap-anywhere text-muted-foreground">{project.clientName}</span>
        )}
      </div>
      {project.state !== "active" && <ProjectStateBadge state={project.state} />}
      {health?.rating && <HealthBadge rating={health.rating} />}
      {bottleneck ? (
        <div className="flex flex-col gap-1.5 border-t pt-2">
          <Link
            href={`/projects/${project.id}/tasks/${bottleneck.id}`}
            className="font-semibold wrap-anywhere text-primary hover:underline"
          >
            {workTitle(bottleneck)}
          </Link>
          <WaitingOn item={bottleneck} />
          {bottleneck.dueDate && <DueDate date={bottleneck.dueDate} overdue={bottleneck.overdue} />}
          {waiting > 1 && (
            <span className="text-xs text-muted-foreground">+{waiting - 1} more waiting</span>
          )}
        </div>
      ) : (
        <p className="border-t pt-2 text-xs text-muted-foreground">{nothingWaits(card)}</p>
      )}
    </>
  );
}

export function ProjectBoard({
  mine,
  canMove,
  initialCards,
}: {
  mine: boolean;
  canMove: boolean;
  initialCards?: BoardProjectDto[];
}) {
  const queryClient = useQueryClient();
  const key = ["projects", "board", mine];
  const { data, error } = useQuery({
    queryKey: key,
    queryFn: () => api<BoardProjectDto[]>(`/board/projects?mine=${mine}`),
    initialData: initialCards,
  });
  const [closed, setClosed] = useState(false);

  const move = useMutation({
    mutationFn: ({ id, to }: Change) => api(`/projects/${id}`, { method: "PATCH", body: { stage: to } }),
    // The card goes where it was put at once, and comes back if that is refused.
    onMutate: async ({ id, to }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<BoardProjectDto[]>(key);
      queryClient.setQueryData(
        key,
        before?.map((card) =>
          card.project.id === id ? { ...card, project: { ...card.project, stage: to } } : card,
        ),
      );
      return { before };
    },
    onSuccess: (_data, change) => {
      const said = `${change.title} moved to ${STAGE_LABELS[change.to]}`;
      if (change.undo) return toast.success(said);
      toast.success(said, {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () => move.mutate({ ...change, from: change.to, to: change.from, undo: true }),
        },
      });
    },
    onError: (failure, change, context) => {
      queryClient.setQueryData(key, context?.before);
      toast.error(`${change.title} was not moved: ${failure.message}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  if (!data) return error ? <FormError error={error} /> : <BoardSkeleton />;
  const live = data.filter((c) => c.project.state === "active" || c.project.state === "on_hold");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {canMove
            ? "Moving a card changes the project’s stage, and is written to its timeline."
            : "The projects you work on, by stage. Account management moves them."}
        </p>
        <div className="w-fit">
          <CheckField label="Show completed and cancelled" checked={closed} onChange={setClosed} />
        </div>
      </div>
      <FormError error={error} />
      <Kanban
        label="Projects by stage"
        columns={COLUMNS}
        cards={closed ? data : live}
        idOf={(card) => card.project.id}
        titleOf={(card) => card.project.bookTitle}
        columnOf={(card) => card.project.stage}
        refusal={() => (canMove ? null : "Only account management can move a project")}
        onMove={(card, to) =>
          move.mutate({
            id: card.project.id,
            title: card.project.bookTitle,
            from: card.project.stage,
            to,
          })
        }
      >
        {(card) => <Card card={card} />}
      </Kanban>
    </div>
  );
}
