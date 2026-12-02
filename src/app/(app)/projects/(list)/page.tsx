import type { Metadata } from "next";
import { requireStaff } from "@/auth/session";
import { ProjectsView } from "@/components/projects/projects-view";
import { getDb } from "@/db";
import { listProjects } from "@/server/projects";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  const staff = await requireStaff();
  const mine = (await searchParams).view === "mine";
  const projects = await listProjects(getDb(), { mineFor: mine ? staff.id : undefined });
  return <ProjectsView key={String(mine)} mine={mine} initialProjects={projects} />;
}
