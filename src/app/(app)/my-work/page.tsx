import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { MyWorkView } from "@/components/my-work/my-work-view";
import { TaskWorkView } from "@/components/my-work/task-work-view";
import { getDb } from "@/db";
import { managesAccounts } from "@/lib/roles";
import { getMyWork } from "@/server/my-work";

export const metadata: Metadata = { title: "My work" };

export default async function MyWorkPage() {
  const staff = await requireStaff("anyone");
  const work = await getMyWork(getDb(), staff);
  if (managesAccounts(staff.role)) {
    return <MyWorkView initialWork={work} />;
  }
  return <TaskWorkView initialWork={work} />;
}
