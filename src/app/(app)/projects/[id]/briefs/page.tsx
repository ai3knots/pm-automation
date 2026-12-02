import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { BriefsView } from "@/components/briefs/briefs-view";
import { getDb } from "@/db";
import { getBookDetails } from "@/server/book-details";
import { listBriefs } from "@/server/briefs";
import { orNotFound } from "@/server/or-not-found";
import { loadProject } from "@/server/page-data";

export async function generateMetadata({ params }: PageProps<"/projects/[id]/briefs">): Promise<Metadata> {
  return { title: `Briefs and book: ${(await loadProject((await params).id)).bookTitle}` };
}

export default async function BriefsPage({ params }: PageProps<"/projects/[id]/briefs">) {
  const { id } = await params;
  await requireStaff();
  const db = getDb();
  const [project, briefs, details] = await Promise.all([
    loadProject(id),
    orNotFound(listBriefs(db, id)),
    orNotFound(getBookDetails(db, id)),
  ]);
  return <BriefsView key={id} initialProject={project} initialBriefs={briefs} initialDetails={details} />;
}
