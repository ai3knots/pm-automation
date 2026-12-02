import { requireStaff } from "@/auth/session";
import { ClientsView } from "@/components/clients/clients-view";
import { getDb } from "@/db";
import { listClients } from "@/server/clients";

export default async function ClientsPage() {
  await requireStaff();
  return <ClientsView initialClients={await listClients(getDb())} />;
}
