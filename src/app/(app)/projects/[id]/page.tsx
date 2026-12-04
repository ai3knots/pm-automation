import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectDetail } from "@/components/projects/project-detail";
import { getDb } from "@/db";
import { listDeliverables } from "@/server/deliverables";
import { getProjectHealth } from "@/server/health";
import { orNotFound } from "@/server/or-not-found";
import { loadProject } from "@/server/page-data";
import { getProjectStatus } from "@/server/status";
import { getCardOptions, listProjectTasks } from "@/server/tasks";
import { listTimeline } from "@/server/timeline";

export async function generateMetadata({ params }: PageProps<"/projects/[id]">): Promise<Metadata> {
  return { title: (await loadProject((await params).id)).bookTitle };
}

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const staff = await requireStaff();
  const { id } = await params;
  const db = getDb();
  const project = await loadProject(id);
  const status = await orNotFound(getProjectStatus(db, id));
  const projectId = project.id;
  const [deliverables, tasks, cardOptions, timeline, health] = await Promise.all([
    listDeliverables(db, projectId, { includeArchived: true }),
    listProjectTasks(db, staff, projectId),
    getCardOptions(db, staff, projectId),
    listTimeline(db, projectId),
    getProjectHealth(db, projectId),
  ]);
  // Keyed, so form state never carries over from one project to another.
  return (
    <ProjectDetail
      key={id}
      selfId={staff.id}
      initialProject={project}
      initialStatus={status}
      initialDeliverables={deliverables}
      initialTasks={tasks}
      cardOptions={cardOptions}
      initialTimeline={timeline}
      initialHealth={health}
    />
  );
}
