import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireStaff } from "@/auth/session";
import { DeliverableView } from "@/components/versions/deliverable-view";
import { getDb } from "@/db";
import { deliverableTitle } from "@/lib/domain";
import { loadDeliverable, loadProject } from "@/server/page-data";
import { canReview } from "@/server/reviews";
import { getRevisions } from "@/server/revision-work";
import { businessTimeZone } from "@/server/time-zone";
import { listVersions } from "@/server/versions";

type Props = PageProps<"/projects/[id]/deliverables/[deliverableId]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, deliverableId } = await params;
  const [deliverable, project] = await Promise.all([loadDeliverable(deliverableId), loadProject(id)]);
  return { title: `${deliverableTitle(deliverable)}: ${project.bookTitle}` };
}

export default async function DeliverablePage({ params }: Props) {
  const staff = await requireStaff();
  const { id, deliverableId } = await params;
  const db = getDb();
  const deliverable = await loadDeliverable(deliverableId);
  if (deliverable.projectId !== id) notFound();
  const [project, revisions, versions] = await Promise.all([
    loadProject(id),
    getRevisions(db, staff, deliverableId),
    listVersions(db, deliverableId),
  ]);
  return (
    <DeliverableView
      key={deliverableId}
      timeZone={businessTimeZone()}
      canReview={canReview(staff, project.pmId)}
      project={project}
      initialDeliverable={deliverable}
      initialRevisions={revisions}
      initialVersions={versions}
    />
  );
}
