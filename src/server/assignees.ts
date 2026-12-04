import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { staffUsers } from "../db/schema";
import { canBeAm, canBePm } from "../lib/roles";
import { AppError } from "./errors";

/** Rejects giving new work to someone who has left. Returns the person, if one was given. */
export async function requireActiveStaff(db: Db, staffId: string) {
  const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, staffId));
  if (!staff?.isActive) throw new AppError(400, "That person is not an active staff member");
  return staff;
}

/** Checks that a newly assigned PM or AM is an active staff member whose role allows it. */
export async function checkRole(db: Db, staffId: string | null | undefined, as: "pm" | "am") {
  if (!staffId) return;
  const staff = await requireActiveStaff(db, staffId);
  if (!(as === "pm" ? canBePm : canBeAm)(staff.role)) {
    throw new AppError(400, `That person cannot be assigned as ${as.toUpperCase()}`);
  }
}
