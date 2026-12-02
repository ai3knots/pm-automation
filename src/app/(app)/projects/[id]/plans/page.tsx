import { requireStaff } from "@/auth/session";
import { PlansView } from "@/components/plans/plans-view";
import { getDb } from "@/db";
import { orNotFound } from "@/server/or-not-found";
import { listPlans } from "@/server/plans";
import { getProject } from "@/server/projects";

export default async function PlansPage({ params }: PageProps<"/projects/[id]/plans">) {
  await requireStaff();
  const { id } = await params;
  const project = await orNotFound(getProject(getDb(), id));
  return <PlansView key={id} initialProject={project} initialPlans={await listPlans(getDb(), id)} />;
}
