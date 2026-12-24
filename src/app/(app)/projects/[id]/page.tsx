import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectDetail } from "@/components/projects/project-detail";
import { TeamOverview } from "@/components/projects/team-overview";
import { getDb } from "@/db";
import { hasFullProjectView } from "@/lib/rbac";
import { getAgreedServices } from "@/server/agreed-services";
import { listClientWork } from "@/server/client-tasks";
import { getHandoff } from "@/server/handoff";
import { getProjectHealth } from "@/server/health";
import { orNotFound } from "@/server/or-not-found";
import { loadProject, loadProjectHeading, loadTaskBoard } from "@/server/page-data";
import { getProjectStatus } from "@/server/status";
import { getCardOptions, listProjectTasks } from "@/server/tasks";
import { listTimeline } from "@/server/timeline";

export async function generateMetadata({ params }: PageProps<"/projects/[id]">): Promise<Metadata> {
  return { title: (await loadProjectHeading((await params).id)).bookTitle };
}

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const staff = await requireStaff("projects");
  const { id } = await params;
  if (!hasFullProjectView(staff)) return <TeamOverview key={id} initialBoard={await loadTaskBoard(id)} />;
  // Refuses first, so nothing else is read about a project this person may not see.
  await loadProject(id);
  const db = getDb();
  const [project, status, work, tasks, cardOptions, timeline, health, handoff, agreed] =
    await Promise.all([
      loadProject(id),
      orNotFound(getProjectStatus(db, id)),
      listClientWork(db, id, { includeCancelled: true }),
      listProjectTasks(db, staff, id),
      getCardOptions(db, staff, id),
      listTimeline(db, id),
      getProjectHealth(db, id),
      getHandoff(db, id),
      getAgreedServices(db, staff, id),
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
      handoffConfirmed={handoff.confirmedAt !== null}
      initialAgreed={agreed}
    />
  );
}
