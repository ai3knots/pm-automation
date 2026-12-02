import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectsView } from "@/components/projects/projects-view";
import { getDb } from "@/db";
import { listBoardProjects } from "@/server/boards";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const staff = await requireStaff();
  const { view, whose } = await searchParams;
  const board = view === "board";
  const mine = view === "mine" || whose === "mine";
  return (
    <ProjectsView
      key={`${board}-${mine}`}
      board={board}
      mine={mine}
      initialProjects={await listBoardProjects(getDb(), staff, { mine })}
    />
  );
}
