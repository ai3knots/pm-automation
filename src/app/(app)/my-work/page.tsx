import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { MyWorkView } from "@/components/my-work/my-work-view";
import { TaskWorkView } from "@/components/my-work/task-work-view";
import { getDb } from "@/db";
import { can } from "@/lib/rbac";
import { managesAccounts } from "@/lib/roles";
import { getMyWork } from "@/server/my-work";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "My work" };

export default async function MyWorkPage() {
  const staff = await requireStaff("anyone");
  const work = await getMyWork(getDb(), staff);
  const timeZone = businessTimeZone();
  if (managesAccounts(staff.role)) {
    return <MyWorkView initialWork={work} timeZone={timeZone} />;
  }
  return (
    <TaskWorkView
      initialWork={work}
      canLeads={can(staff, "leads.read")}
      canSales={can(staff, "projects.financials.read") || can(staff, "leads.write")}
    />
  );
}
