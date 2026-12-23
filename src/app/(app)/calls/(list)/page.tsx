import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { CallsView } from "@/components/calls/calls-view";
import { can } from "@/lib/rbac";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Calls" };

export default async function CallsPage() {
  const staff = await requireStaff("client_comms.read");
  return <CallsView timeZone={businessTimeZone()} isAdmin={can(staff, "agent.admin")} />;
}
