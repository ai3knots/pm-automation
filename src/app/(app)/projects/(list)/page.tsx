import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectsView } from "@/components/projects/projects-view";
import { getDb } from "@/db";
import { listBoardProjects } from "@/server/boards";
import { listAssignableStaff } from "@/server/staff";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const staff = await requireStaff();
  const { view, whose } = await searchParams;
  const viewMode = view === "board" ? "board" : view === "sheet" ? "sheet" : "list";
  const mine = view === "mine" || whose === "mine";

  const db = getDb();
  const [projects, assignable] = await Promise.all([
    listBoardProjects(db, staff, { mine }),
    viewMode === "sheet" ? listAssignableStaff(db) : Promise.resolve([]),
  ]);

  return (
    <ProjectsView
      key={`${viewMode}-${mine}`}
      selfId={staff.id}
      viewMode={viewMode}
      mine={mine}
      initialProjects={projects}
      staffList={assignable.map((s) => ({
        id: s.id,
        name: s.name,
        canBePm: s.traits.canBePm,
        canBeAm: s.traits.canBeAm,
      }))}
    />
  );
}
