import type { Metadata } from "next";

import { ClientDetail } from "@/components/clients/client-detail";
import { getDb } from "@/db";
import { loadClient } from "@/server/page-data";
import { listProjects } from "@/server/projects";

export async function generateMetadata({ params }: PageProps<"/clients/[id]">): Promise<Metadata> {
  return { title: (await loadClient((await params).id)).name };
}

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  const client = await loadClient((await params).id);
  const projects = await listProjects(getDb(), { clientId: client.id });
  return <ClientDetail initialClient={client} initialProjects={projects} />;
}
