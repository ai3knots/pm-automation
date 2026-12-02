import type { Metadata } from "next";

import { PlansView } from "@/components/plans/plans-view";
import { getDb } from "@/db";
import { loadProject } from "@/server/page-data";
import { listPlans } from "@/server/plans";

export async function generateMetadata({ params }: PageProps<"/projects/[id]/plans">): Promise<Metadata> {
  return { title: `Plans: ${(await loadProject((await params).id)).bookTitle}` };
}

export default async function PlansPage({ params }: PageProps<"/projects/[id]/plans">) {
  const { id } = await params;
  const project = await loadProject(id);
  return <PlansView key={id} initialProject={project} initialPlans={await listPlans(getDb(), id)} />;
}
