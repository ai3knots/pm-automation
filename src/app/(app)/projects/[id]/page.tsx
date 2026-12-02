import { requireStaff } from "@/auth/session";
import { ProjectDetail } from "@/components/projects/project-detail";
import { getDb } from "@/db";
import { orNotFound } from "@/server/or-not-found";
import { getProject } from "@/server/projects";

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  await requireStaff();
  const { id } = await params;
  return <ProjectDetail initialProject={await orNotFound(getProject(getDb(), id))} />;
}
