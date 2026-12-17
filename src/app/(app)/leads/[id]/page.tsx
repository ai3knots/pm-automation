import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { LeadDetail } from "@/components/leads/lead-detail";
import { getDb } from "@/db";
import { can } from "@/lib/rbac";
import { managesAccounts } from "@/lib/roles";
import { listBoardProjects } from "@/server/boards";
import { listBrands, listLeadSources } from "@/server/brands";
import { getDoNotCall } from "@/server/do-not-call";
import { listLeadHistory, listLeadNotes, listLeadOwners } from "@/server/leads";
import { loadLead } from "@/server/page-data";
import { businessTimeZone } from "@/server/time-zone";

export async function generateMetadata({ params }: PageProps<"/leads/[id]">): Promise<Metadata> {
  return { title: (await loadLead((await params).id)).name };
}

export default async function LeadPage({ params }: PageProps<"/leads/[id]">) {
  const staff = await requireStaff("leads");
  const { id } = await params;
  // Refuses first, so nothing else is read about a lead this person may not see.
  const lead = await loadLead(id);
  const db = getDb();
  const [history, notes, owners, brands, sources, account] = await Promise.all([
    listLeadHistory(db, staff, id),
    listLeadNotes(db, staff, id),
    listLeadOwners(db, staff),
    listBrands(db),
    listLeadSources(db),
    managesAccounts(staff.role)
      ? Promise.all([listBoardProjects(db, staff, { clientId: id }), getDoNotCall(db, id)]).then(
          ([projects, doNotCall]) => ({ projects, doNotCall }),
        )
      : null,
  ]);
  return (
    <LeadDetail
      key={id}
      role={staff.role}
      currentUserId={staff.id}
      canClientComms={can(staff, "client_comms.read")}
      initialLead={lead}
      initialHistory={history}
      initialNotes={notes}
      owners={owners}
      brands={brands}
      sources={sources}
      account={account}
      timeZone={businessTimeZone()}
    />
  );
}
