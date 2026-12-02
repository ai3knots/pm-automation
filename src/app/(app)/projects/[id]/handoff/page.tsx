import { requireStaff } from "@/auth/session";
import { HandoffView } from "@/components/handoff/handoff-view";
import { getDb } from "@/db";
import { getClient } from "@/server/clients";
import { getHandoff } from "@/server/handoff";
import { orNotFound } from "@/server/or-not-found";
import { listPlans } from "@/server/plans";
import { getProject } from "@/server/projects";
import { businessTimeZone } from "@/server/time-zone";

export default async function HandoffPage({ params }: PageProps<"/projects/[id]/handoff">) {
  await requireStaff();
  const { id } = await params;
  const db = getDb();
  const project = await orNotFound(getProject(db, id));
  return (
    <HandoffView
      key={id}
      timeZone={businessTimeZone()}
      initialProject={project}
      initialClient={await getClient(db, project.clientId)}
      initialPlans={await listPlans(db, id)}
      initialHandoff={await getHandoff(db, id)}
    />
  );
}
