import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectsView } from "@/components/projects/projects-view";
import { getDb } from "@/db";
import { listBoardProjects } from "@/server/boards";
import { listProjects } from "@/server/projects";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const staff = await requireStaff();
  const { view, whose } = await searchParams;
  const board = view === "board";
  const mine = view === "mine" || whose === "mine";
  const db = getDb();
  return (
    <ProjectsView
      key={`${board}-${mine}`}
      mine={mine}
      {...(board
        ? { initialBoard: await listBoardProjects(db, staff, { mine }) }
        : { initialProjects: await listProjects(db, { mineFor: mine ? staff.id : undefined }) })}
    />
  );
}
