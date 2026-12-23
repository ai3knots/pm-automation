import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ProjectFilesView } from "@/components/projects/project-files-view";
import { getDb } from "@/db";
import { loadProjectHeading } from "@/server/page-data";
import { listProjectFiles } from "@/server/project-files";
import { businessTimeZone } from "@/server/time-zone";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  return { title: `Files: ${(await loadProjectHeading((await params).id)).bookTitle}` };
}

export default async function ProjectFilesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const staff = await requireStaff("projects");
  const [project, files] = await Promise.all([
    loadProjectHeading(id),
    listProjectFiles(getDb(), staff, id),
  ]);

  return (
    <ProjectFilesView
      key={id}
      project={project}
      timeZone={businessTimeZone()}
      initialFiles={files}
    />
  );
}
