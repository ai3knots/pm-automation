// The one place that answers "who is signed in?". Every page and API route checks here.
import "server-only";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import type { StaffDto, StaffRole } from "@/lib/domain";
import { type Access, hasAccess } from "@/lib/roles";

import { getAuth } from ".";

export const getStaff = cache(async (): Promise<StaffDto | null> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session?.user.isActive) return null;
  const { id, name, email, role } = session.user;
  return { id, name, email, role: role as StaffRole, isActive: true };
});

/**
 * For pages: sends signed-out visitors to sign-in, and hides pages from roles
 * without access. As for routes, a page is closed to task-only roles unless it says.
 */
export async function requireStaff(access: Access = "accounts") {
  const staff = await getStaff();
  if (!staff) redirect("/login");
  if (!hasAccess(staff.role, access)) notFound();
  return staff;
}
