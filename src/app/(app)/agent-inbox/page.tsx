import type { Metadata } from "next";
import { Suspense } from "react";

import { requireStaff } from "@/auth/session";
import { AgentInbox, type AgentInboxTab } from "@/components/agent/agent-inbox";
import { getDb } from "@/db";
import { isAdmin, managesAccounts } from "@/lib/roles";
import { getInbox } from "@/server/agent/inbox";

export const metadata: Metadata = { title: "Agent inbox" };

const VALID_TABS = new Set<AgentInboxTab>(["queue", "calls", "autopilot", "knowledge", "traces"]);

export default async function AgentInboxPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const [staff, params] = await Promise.all([requireStaff(), searchParams]);
  const initialTab: AgentInboxTab =
    params?.tab && VALID_TABS.has(params.tab as AgentInboxTab)
      ? (params.tab as AgentInboxTab)
      : "queue";

  return (
    <Suspense fallback={null}>
      <AgentInbox
        initialInbox={await getInbox(getDb(), staff)}
        initialTab={initialTab}
        isAdmin={isAdmin(staff.role)}
        managesAccounts={managesAccounts(staff.role)}
      />
    </Suspense>
  );
}
