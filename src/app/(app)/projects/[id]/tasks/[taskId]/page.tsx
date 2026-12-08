import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireStaff } from "@/auth/session";
import { CardView } from "@/components/tasks/card-view";
import { getDb } from "@/db";
import type { StaffDto } from "@/lib/domain";
import { managesAccounts } from "@/lib/roles";
import { getDeliverable } from "@/server/deliverables";
import { loadCard, loadProject } from "@/server/page-data";
import { canReview } from "@/server/reviews";
import { getRevisions } from "@/server/revision-work";
import { businessTimeZone } from "@/server/time-zone";
import { listVersions } from "@/server/versions";

/** Versions, decisions and rounds: read only for account management, so never sent to others. */
async function loadClientPanel(staff: StaffDto, projectId: string, taskId: string) {
  const db = getDb();
  const [project, deliverable, versions, revisions] = await Promise.all([
    loadProject(projectId),
    getDeliverable(db, taskId),
    listVersions(db, taskId),
    getRevisions(db, staff, taskId),
  ]);
  return {
    project,
    deliverable,
    versions,
    revisions,
    canReview: canReview(staff, project.pmId),
    timeZone: businessTimeZone(),
  };
}

export async function generateMetadata({
  params,
}: PageProps<"/projects/[id]/tasks/[taskId]">): Promise<Metadata> {
  return { title: (await loadCard((await params).taskId)).task.title };
}

export default async function CardPage({ params }: PageProps<"/projects/[id]/tasks/[taskId]">) {
  const staff = await requireStaff("anyone");
  const { id, taskId } = await params;
  const card = await loadCard(taskId);
  if (card.project.id !== id) notFound();
  const manages = managesAccounts(staff.role);
  return (
    <CardView
      key={taskId}
      viewer={{ id: staff.id, role: staff.role }}
      seesProject={manages}
      initialCard={card}
      clientPanel={manages && card.task.client ? await loadClientPanel(staff, id, taskId) : null}
    />
  );
}
