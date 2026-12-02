import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BriefPage } from "@/components/briefs/brief-page";
import { getDb } from "@/db";
import { BRIEF_TYPES, BRIEF_TYPE_LABELS, type BriefType } from "@/lib/intake";
import { listBriefs } from "@/server/briefs";
import { loadProject } from "@/server/page-data";

const known = (type: string): type is BriefType => (BRIEF_TYPES as readonly string[]).includes(type);

export async function generateMetadata({
  params,
}: PageProps<"/projects/[id]/briefs/[type]">): Promise<Metadata> {
  const { id, type } = await params;
  if (!known(type)) notFound();
  return { title: `${BRIEF_TYPE_LABELS[type]}: ${(await loadProject(id)).bookTitle}` };
}

export default async function BriefAnswersPage({
  params,
}: PageProps<"/projects/[id]/briefs/[type]">) {
  const { id, type } = await params;
  if (!known(type)) notFound();
  const project = await loadProject(id);
  const briefs = await listBriefs(getDb(), id);
  return <BriefPage key={`${id}-${type}`} project={project} type={type} initialBriefs={briefs} />;
}
