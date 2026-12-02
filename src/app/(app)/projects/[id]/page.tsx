import { requireStaff } from "@/auth/session";
import { ProjectDetail } from "@/components/projects/project-detail";
import { getDb } from "@/db";
import { orNotFound } from "@/server/or-not-found";
import { getProjectStatus } from "@/server/status";
import { listTimeline } from "@/server/timeline";

export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  await requireStaff();
  const { id } = await params;
  const status = await orNotFound(getProjectStatus(getDb(), id));
  const timeline = await listTimeline(getDb(), status.project.id);
  // Keyed, so form state never carries over from one project to another.
  return <ProjectDetail key={id} initialStatus={status} initialTimeline={timeline} />;
}
