import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ClientsView } from "@/components/clients/clients-view";
import { getDb } from "@/db";
import { listClients } from "@/server/clients";
import { listProjects } from "@/server/projects";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
  await requireStaff();
  const db = getDb();
  const [clients, projects] = await Promise.all([listClients(db), listProjects(db)]);
  return <ClientsView initialClients={clients} initialProjects={projects} />;
}
