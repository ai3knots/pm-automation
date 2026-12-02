import { requireStaff } from "@/auth/session";
import { ClientDetail } from "@/components/clients/client-detail";
import { getDb } from "@/db";
import { getClient } from "@/server/clients";
import { orNotFound } from "@/server/or-not-found";
import { listProjects } from "@/server/projects";

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  await requireStaff();
  const { id } = await params;
  const client = await orNotFound(getClient(getDb(), id));
  const projects = await listProjects(getDb(), { clientId: client.id });
  return <ClientDetail initialClient={client} initialProjects={projects} />;
}
