import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ClientDetail } from "@/components/clients/client-detail";
import { getDb } from "@/db";
import { listBoardProjects } from "@/server/boards";
import { orNotFound } from "@/server/or-not-found";
import { loadClient } from "@/server/page-data";

export async function generateMetadata({ params }: PageProps<"/clients/[id]">): Promise<Metadata> {
  return { title: (await loadClient((await params).id)).name };
}

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  const staff = await requireStaff();
  const { id } = await params;
  const [client, projects] = await Promise.all([
    loadClient(id),
    orNotFound(listBoardProjects(getDb(), staff, { clientId: id })),
  ]);
  return <ClientDetail key={id} initialClient={client} initialProjects={projects} />;
}
