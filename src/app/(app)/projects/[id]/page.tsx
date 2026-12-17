import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectDetail } from "@/components/projects/project-detail";
import { getDb } from "@/db";
import { getBriefing } from "@/server/ai/analyst";
import { listClientWork } from "@/server/client-tasks";
import { getHandoff } from "@/server/handoff";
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
  const [project, status, work, tasks, cardOptions, timeline, health, briefing, handoff] =
    await Promise.all([
      loadProject(id),
      orNotFound(getProjectStatus(db, id)),
      listClientWork(db, id, { includeCancelled: true }),
      listProjectTasks(db, staff, id),
      getCardOptions(db, staff, id),
      listTimeline(db, id),
      getProjectHealth(db, id),
      getBriefing(db, id),
      getHandoff(db, id),
    ]);
  // Keyed, so form state never carries over from one project to another.
  return (
    <ProjectDetail
      key={id}
      selfId={staff.id}
      initialProject={project}
      initialStatus={status}
      initialWork={work}
      initialTasks={tasks}
      cardOptions={cardOptions}
      initialTimeline={timeline}
      initialHealth={health}
      briefing={briefing}
      handoffConfirmed={handoff.confirmedAt !== null}
    />
  );
}
