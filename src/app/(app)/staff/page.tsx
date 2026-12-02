import type { Metadata } from "next";
import { requireStaff } from "@/auth/session";
import { StaffView } from "@/components/staff/staff-view";
import { getDb } from "@/db";
import { listStaff } from "@/server/staff";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage() {
  const admin = await requireStaff("admin");
  return <StaffView initialStaff={await listStaff(getDb())} selfId={admin.id} />;
}
