"use client";

// The drag and drop code is only fetched by someone who opens a board.
import dynamic from "next/dynamic";

import { BoardSkeleton } from "./board-skeleton";

export const ProjectBoard = dynamic(
  () => import("./project-board").then((module) => module.ProjectBoard),
  { loading: () => <BoardSkeleton /> },
);

export const DeliverableBoard = dynamic(
  () => import("./deliverable-board").then((module) => module.DeliverableBoard),
  { loading: () => <BoardSkeleton /> },
);

export const TaskKanban = dynamic(
  () => import("@/components/tasks/task-board").then((module) => module.TaskKanban),
  { loading: () => <BoardSkeleton /> },
);
