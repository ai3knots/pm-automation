import { hashPassword } from "better-auth/crypto";
import { asc, eq, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { accounts, sessions, staffUsers } from "../db/schema";
import type { StaffDto } from "../lib/domain";
import { AppError } from "./errors";
import { parse, parseId, staffCreate, staffUpdate } from "./validation";

const columns = {
  id: staffUsers.id,
  name: staffUsers.name,
  email: staffUsers.email,
  role: staffUsers.role,
  isActive: staffUsers.isActive,
};

function requireAdmin(actor: StaffDto) {
  if (actor.role !== "admin") throw new AppError(403, "Only an admin can manage staff");
}

export async function listStaff(db: Db): Promise<StaffDto[]> {
  return db.select(columns).from(staffUsers).orderBy(asc(staffUsers.name));
}

export async function findStaffByEmail(db: Db, email: string) {
  const [staff] = await db
    .select(columns)
    .from(staffUsers)
    .where(eq(sql`lower(${staffUsers.email})`, email.trim().toLowerCase()));
  return staff;
}

/** Sets the password used for email sign-in. */
export async function setPassword(db: Db, userId: string, password: string) {
  const hash = await hashPassword(password);
  await db
    .insert(accounts)
    .values({ userId, accountId: userId, providerId: "credential", password: hash })
    .onConflictDoUpdate({
      target: [accounts.providerId, accounts.accountId],
      set: { password: hash, updatedAt: new Date() },
    });
}

/** Creates a staff account. Callers are responsible for authorization. */
export async function insertStaff(db: Db, input: unknown): Promise<StaffDto> {
  const { password, ...values } = parse(staffCreate, input);
  return db.transaction(async (tx) => {
    const [staff] = await tx.insert(staffUsers).values(values).onConflictDoNothing().returning(columns);
    if (!staff) throw new AppError(409, "Someone already has that email address");
    await setPassword(tx, staff.id, password);
    return staff;
  });
}

export async function createStaff(db: Db, actor: StaffDto, input: unknown) {
  requireAdmin(actor);
  return insertStaff(db, input);
}

export async function updateStaff(db: Db, actor: StaffDto, id: string, input: unknown) {
  requireAdmin(actor);
  const { password, ...values } = parse(staffUpdate, input);
  const staffId = parseId(id);
  // Stops the last admin from locking everyone out.
  if (staffId === actor.id && (values.isActive === false || (values.role && values.role !== "admin"))) {
    throw new AppError(400, "You cannot remove your own admin access");
  }
  return db.transaction(async (tx) => {
    const [staff] = await tx
      .update(staffUsers)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(staffUsers.id, staffId))
      .returning(columns);
    if (!staff) throw new AppError(404, "Staff member not found");
    if (password) await setPassword(tx, staffId, password);
    // A deactivated account or a reset password signs that person out everywhere.
    if (values.isActive === false || (password && staffId !== actor.id)) {
      await tx.delete(sessions).where(eq(sessions.userId, staffId));
    }
    return staff;
  });
}
