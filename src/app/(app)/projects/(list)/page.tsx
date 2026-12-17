import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectsView } from "@/components/projects/projects-view";
import { getDb } from "@/db";
import { can } from "@/lib/rbac";
import { listBoardProjects } from "@/server/boards";
import { listDeals } from "@/server/deals";
import { listAssignableStaff } from "@/server/staff";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const staff = await requireStaff();
  const { view, whose } = await searchParams;
  const viewMode = view === "board" ? "board" : view === "sheet" ? "sheet" : "list";
  const mine = view === "mine" || whose === "mine";

  const db = getDb();
  const [projects, assignable, pendingDeals] = await Promise.all([
    listBoardProjects(db, staff, { mine }),
    viewMode === "sheet" ? listAssignableStaff(db) : Promise.resolve([]),
    can(staff, "projects.financials.read")
      ? listDeals(db, staff, { handoffStatus: "pending_pm" })
      : Promise.resolve([]),
  ]);

  return (
    <ProjectsView
      key={`${viewMode}-${mine}`}
      viewMode={viewMode}
      mine={mine}
      initialProjects={projects}
      initialPendingDeals={pendingDeals}
      staffList={assignable.map((s) => ({
        id: s.id,
        name: s.name,
        canBePm: s.traits.canBePm,
        canBeAm: s.traits.canBeAm,
      }))}
    />
  );
}
