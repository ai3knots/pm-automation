import { requireStaff } from "@/auth/session";
import { ProjectsView } from "@/components/projects/projects-view";
import { getDb } from "@/db";
import { listProjects } from "@/server/projects";

export default async function ProjectsPage() {
  await requireStaff();
  return <ProjectsView initialProjects={await listProjects(getDb())} />;
}
