import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { roles, staffUserRoles, staffUsers } from "../db/schema";
import { AppError } from "./errors";
import { seedRolesInTx } from "./rbac-seed";

/** Rejects giving new work to someone who has left. Returns the person, if one was given. */
export async function requireActiveStaff(db: Db, staffId: string) {
  const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.id, staffId));
  if (!staff?.isActive) throw new AppError(400, "That person is not an active staff member");
  return staff;
}

/** Checks that a newly assigned PM or AM is an active staff member whose role trait allows it. */
export async function checkRole(db: Db, staffId: string | null | undefined, as: "pm" | "am") {
  if (!staffId) return;
  await requireActiveStaff(db, staffId);
  await seedRolesInTx(db);
  const traitCol = as === "pm" ? roles.canBePm : roles.canBeAm;
  const [eligible] = await db
    .select({ roleId: roles.id })
    .from(staffUserRoles)
    .innerJoin(roles, eq(roles.id, staffUserRoles.roleId))
    .where(and(eq(staffUserRoles.staffId, staffId), eq(traitCol, true)))
    .limit(1);
  if (!eligible) {
    throw new AppError(400, `That person cannot be assigned as ${as.toUpperCase()}`);
  }
}
