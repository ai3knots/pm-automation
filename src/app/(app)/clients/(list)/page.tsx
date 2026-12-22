import { MessageSquare, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { requireStaff } from "@/auth/session";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { STAGE_LABELS } from "@/lib/domain";
import { listLeads } from "@/server/leads";
import { listProjects } from "@/server/projects";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
  const staff = await requireStaff("client_comms.read");
  const db = getDb();
  const [clients, projects] = await Promise.all([listLeads(db, staff), listProjects(db)]);
  const booksOf = Map.groupBy(projects, (p) => p.clientId);
  const mine = (id: string) => (booksOf.get(id) ?? []).some((p) => p.pmId === staff.id || p.amId === staff.id);
  // My own clients first. The list already comes in name order.
  const rows = clients.toSorted((a, b) => Number(mine(b.id)) - Number(mine(a.id)));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Clients" description="Open a client to chat with their project agent." />
      {rows.length === 0 ? (
        <EmptyState icon={Users} title="No clients yet." description="A client appears when sales sends the handoff form." />
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {rows.map((client) => {
            const books = booksOf.get(client.id) ?? [];
            const managers = [...new Set(books.flatMap((p) => p.pmName ?? []))];
            return (
              <li key={client.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4 text-sm">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Link
                    href={`/clients/${client.id}`}
                    className="font-heading text-base font-semibold wrap-anywhere hover:underline"
                  >
                    {client.name}
                  </Link>
                  <span className="wrap-anywhere text-muted-foreground">
                    {books.length > 0
                      ? books.map((p) => `${p.bookTitle} (${STAGE_LABELS[p.stage]})`).join(", ")
                      : "No books yet"}
                  </span>
                  {managers.length > 0 && (
                    <span className="text-xs text-muted-foreground">Project manager: {managers.join(", ")}</span>
                  )}
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href={`/clients/${client.id}`}>
                    <MessageSquare data-icon="inline-start" aria-hidden="true" />
                    Open chat
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
