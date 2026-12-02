import type { Metadata } from "next";

import { HandoffView } from "@/components/handoff/handoff-view";
import { getDb } from "@/db";
import { getClient } from "@/server/clients";
import { getHandoff } from "@/server/handoff";
import { loadProject } from "@/server/page-data";
import { listPlans } from "@/server/plans";
import { businessTimeZone } from "@/server/time-zone";

export async function generateMetadata({ params }: PageProps<"/projects/[id]/handoff">): Promise<Metadata> {
  return { title: `Handoff: ${(await loadProject((await params).id)).bookTitle}` };
}

export default async function HandoffPage({ params }: PageProps<"/projects/[id]/handoff">) {
  const { id } = await params;
  const project = await loadProject(id);
  const db = getDb();
  const [client, plans, handoff] = await Promise.all([
    getClient(db, project.clientId),
    listPlans(db, id),
    getHandoff(db, id),
  ]);
  return (
    <HandoffView
      key={id}
      timeZone={businessTimeZone()}
      initialProject={project}
      initialClient={client}
      initialPlans={plans}
      initialHandoff={handoff}
    />
  );
}
