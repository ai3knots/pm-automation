import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { LeadsView } from "@/components/leads/leads-view";
import { getDb } from "@/db";
import { managesAccounts } from "@/lib/roles";
import { listBrands, listLeadSources } from "@/server/brands";
import { listLeadOwners, listLeads } from "@/server/leads";
import { listProjects } from "@/server/projects";

export const metadata: Metadata = { title: "Leads" };

export default async function LeadsPage() {
  const staff = await requireStaff("leads");
  const db = getDb();
  const accounts = managesAccounts(staff.role);
  const [leads, owners, brands, sources, projects] = await Promise.all([
    listLeads(db, staff),
    listLeadOwners(db, staff),
    listBrands(db),
    listLeadSources(db),
    accounts ? listProjects(db) : null,
  ]);
  return (
    <LeadsView
      initialLeads={leads}
      initialProjects={projects}
      owners={owners}
      brands={brands}
      sources={sources}
      accounts={accounts}
      currentUserId={staff.id}
      role={staff.role}
    />
  );
}
