import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { staffUsers } from "../db/schema";
import type { StaffRole } from "../lib/domain";
import { AppError } from "./errors";

/** Rejects giving new work to someone who has left. Returns the person, if one was given. */
export async function requireActiveStaff(db: Db, staffId: string) {
  const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, staffId));
  if (!staff?.isActive) throw new AppError(400, "That person is not an active staff member");
  return staff;
}

/** Checks that a newly assigned PM or AM is an active staff member who can hold that role. */
export async function checkRole(db: Db, staffId: string | null | undefined, role: StaffRole) {
  if (!staffId) return;
  const staff = await requireActiveStaff(db, staffId);
  if (staff.role !== role && staff.role !== "admin") {
    throw new AppError(400, `That person cannot be assigned as ${role.toUpperCase()}`);
  }
}
