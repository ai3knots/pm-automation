import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ClientDetail } from "@/components/clients/client-detail";
import { getDb } from "@/db";
import { can } from "@/lib/rbac";
import { managesAccounts } from "@/lib/roles";
import { listBoardProjects } from "@/server/boards";
import { listBrands } from "@/server/brands";
import { getDoNotCall } from "@/server/do-not-call";
import { listLeadNotes } from "@/server/leads";
import { loadLead } from "@/server/page-data";
import { businessTimeZone } from "@/server/time-zone";

export async function generateMetadata({ params }: PageProps<"/clients/[id]">): Promise<Metadata> {
  return { title: (await loadLead((await params).id)).name };
}

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  const staff = await requireStaff("leads");
  const { id } = await params;
  // Refuses first, so nothing else is read about a client this person may not see.
  const client = await loadLead(id);
  const db = getDb();
  const [notes, brands, account] = await Promise.all([
    listLeadNotes(db, staff, id),
    listBrands(db),
    managesAccounts(staff.role)
      ? Promise.all([listBoardProjects(db, staff, { clientId: id }), getDoNotCall(db, id)]).then(
          ([projects, doNotCall]) => ({ projects, doNotCall }),
        )
      : null,
  ]);
  return (
    <ClientDetail
      key={id}
      role={staff.role}
      currentUserId={staff.id}
      canClientComms={can(staff, "client_comms.read")}
      initialClient={client}
      initialNotes={notes}
      brands={brands}
      account={account}
      timeZone={businessTimeZone()}
    />
  );
}
