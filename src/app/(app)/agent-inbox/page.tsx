import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { AgentInbox } from "@/components/agent/agent-inbox";
import { getDb } from "@/db";
import { isAdmin, managesAccounts } from "@/lib/roles";
import { getInbox } from "@/server/agent/inbox";

export const metadata: Metadata = { title: "Agent inbox" };

export default async function AgentInboxPage() {
  const staff = await requireStaff();
  return (
    <AgentInbox
      initialInbox={await getInbox(getDb(), staff)}
      isAdmin={isAdmin(staff.role)}
      managesAccounts={managesAccounts(staff.role)}
    />
  );
}
