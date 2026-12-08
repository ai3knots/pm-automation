import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { LeadDetail } from "@/components/leads/lead-detail";
import { getDb } from "@/db";
import { managesAccounts } from "@/lib/roles";
import { listBoardProjects } from "@/server/boards";
import { getDoNotCall } from "@/server/do-not-call";
import { listLeadHistory, listLeadOwners } from "@/server/leads";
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
  const [history, owners, account] = await Promise.all([
    listLeadHistory(db, staff, id),
    listLeadOwners(db, staff),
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
      initialLead={lead}
      initialHistory={history}
      owners={owners}
      account={account}
      timeZone={businessTimeZone()}
    />
  );
}
