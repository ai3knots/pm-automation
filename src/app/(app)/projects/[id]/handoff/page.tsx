import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { HandoffView } from "@/components/handoff/handoff-view";
import { getDb } from "@/db";
import { answersForClient } from "@/server/account-team";
import { getHandoff } from "@/server/handoff";
import { getClient } from "@/server/leads";
import { orNotFound } from "@/server/or-not-found";
import { loadProject } from "@/server/page-data";
import { listPlans } from "@/server/plans";
import { canReview } from "@/lib/client-task";
import { businessTimeZone } from "@/server/time-zone";

export async function generateMetadata({ params }: PageProps<"/projects/[id]/handoff">): Promise<Metadata> {
  return { title: `Handoff: ${(await loadProject((await params).id)).bookTitle}` };
}

export default async function HandoffPage({ params }: PageProps<"/projects/[id]/handoff">) {
  const { id } = await params;
  const staff = await requireStaff();
  const db = getDb();
  const loading = loadProject(id);
  const [project, client, plans, handoff] = await Promise.all([
    loading,
    // The one read that has to wait: it needs to know whose book this is.
    loading.then((found) => getClient(db, found.clientId)),
    orNotFound(listPlans(db, id)),
    orNotFound(getHandoff(db, id)),
  ]);
  return (
    <HandoffView
      key={id}
      timeZone={businessTimeZone()}
      canClear={canReview(staff, project.pmId)}
      canAccept={canReview(staff, project.pmId) || (await answersForClient(db, staff, id))}
      initialProject={project}
      initialClient={client}
      initialPlans={plans}
      initialHandoff={handoff}
    />
  );
}
