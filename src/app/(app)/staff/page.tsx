import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { StaffView } from "@/components/staff/staff-view";
import { getDb } from "@/db";
import { can } from "@/lib/rbac";
import { listRoles } from "@/server/roles";
import { listStaff } from "@/server/staff";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage() {
  const actor = await requireStaff("staff.read");
  const db = getDb();
  const [staff, roles] = await Promise.all([listStaff(db, actor), listRoles(db)]);
  return (
    <StaffView
      selfId={actor.id}
      timeZone={businessTimeZone()}
      canManageStaff={can(actor, "staff.manage")}
      initialStaff={staff}
      roles={roles}
    />
  );
}
