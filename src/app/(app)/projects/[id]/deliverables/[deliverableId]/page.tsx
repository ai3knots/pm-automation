import { notFound } from "next/navigation";

import { requireStaff } from "@/auth/session";
import { DeliverableView } from "@/components/versions/deliverable-view";
import { getDb } from "@/db";
import { getDeliverable } from "@/server/deliverables";
import { orNotFound } from "@/server/or-not-found";
import { getProject } from "@/server/projects";
import { canReview } from "@/server/reviews";
import { getRevisions } from "@/server/revision-work";
import { businessTimeZone } from "@/server/time-zone";
import { listVersions } from "@/server/versions";

export default async function DeliverablePage({
  params,
}: PageProps<"/projects/[id]/deliverables/[deliverableId]">) {
  const staff = await requireStaff();
  const { id, deliverableId } = await params;
  const db = getDb();
  const deliverable = await orNotFound(getDeliverable(db, deliverableId));
  if (deliverable.projectId !== id) notFound();
  const project = await getProject(db, id);
  return (
    <DeliverableView
      key={deliverableId}
      timeZone={businessTimeZone()}
      canReview={canReview(staff, project.pmId)}
      project={project}
      initialDeliverable={deliverable}
      initialRevisions={await getRevisions(db, staff, deliverableId)}
      initialVersions={await listVersions(db, deliverableId)}
    />
  );
}
