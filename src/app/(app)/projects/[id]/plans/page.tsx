import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { PlansView } from "@/components/plans/plans-view";
import { getDb } from "@/db";
import { orNotFound } from "@/server/or-not-found";
import { loadProject } from "@/server/page-data";
import { listPlans } from "@/server/plans";

export async function generateMetadata({ params }: PageProps<"/projects/[id]/plans">): Promise<Metadata> {
  return { title: `Plans: ${(await loadProject((await params).id)).bookTitle}` };
}

export default async function PlansPage({ params }: PageProps<"/projects/[id]/plans">) {
  const { id } = await params;
  await requireStaff();
  const [project, plans] = await Promise.all([loadProject(id), orNotFound(listPlans(getDb(), id))]);
  return <PlansView key={id} initialProject={project} initialPlans={plans} />;
}
