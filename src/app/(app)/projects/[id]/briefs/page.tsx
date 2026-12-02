import { requireStaff } from "@/auth/session";
import { BriefsView } from "@/components/briefs/briefs-view";
import { getDb } from "@/db";
import { getBookDetails } from "@/server/book-details";
import { listBriefs } from "@/server/briefs";
import { orNotFound } from "@/server/or-not-found";
import { getProject } from "@/server/projects";

export default async function BriefsPage({ params }: PageProps<"/projects/[id]/briefs">) {
  await requireStaff();
  const { id } = await params;
  const db = getDb();
  const project = await orNotFound(getProject(db, id));
  return (
    <BriefsView
      key={id}
      initialProject={project}
      initialBriefs={await listBriefs(db, id)}
      initialDetails={await getBookDetails(db, id)}
    />
  );
}
