import { hashPassword } from "better-auth/crypto";
import { asc, eq, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { accounts, sessions, staffUsers } from "../db/schema";
import type { StaffDto, StaffRecordDto } from "../lib/domain";
import { type Department, headRolesFor, isAdmin, needsDepartment, type StaffRole } from "../lib/roles";
import { AppError } from "./errors";
import { parse, parseId, staffCreate, staffUpdate } from "./validation";

const columns = {
  id: staffUsers.id,
  name: staffUsers.name,
  email: staffUsers.email,
  role: staffUsers.role,
  isActive: staffUsers.isActive,
  department: staffUsers.department,
  reportsToId: staffUsers.reportsToId,
};

function requireAdmin(actor: StaffDto) {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can manage staff");
}

export async function listStaff(db: Db): Promise<StaffRecordDto[]> {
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

type Team = { department: Department | null; reportsToId: string | null };

/**
 * The department and head that go with a role. `wanted` holds only what was
 * asked for: a value carried over from before is dropped if it no longer fits,
 * while a newly chosen one that does not fit is refused.
 */
async function teamFor(
  db: Db,
  role: StaffRole,
  current: Team,
  wanted: Partial<Team>,
  selfId?: string,
): Promise<Team> {
  const department = needsDepartment(role)
    ? wanted.department !== undefined
      ? wanted.department
      : current.department
    : null;
  if (needsDepartment(role) && !department) throw new AppError(400, "Choose their department");

  const reportsToId = wanted.reportsToId !== undefined ? wanted.reportsToId : current.reportsToId;
  if (!reportsToId) return { department, reportsToId: null };

  const [head] = await db.select(columns).from(staffUsers).where(eq(staffUsers.id, reportsToId));
  const fits = head && head.id !== selfId && headRolesFor(role, department).includes(head.role);
  const chosenNow = reportsToId !== current.reportsToId;
  if (fits && (head.isActive || !chosenNow)) return { department, reportsToId };
  if (chosenNow) throw new AppError(400, "That person cannot be their head");
  return { department, reportsToId: null };
}

/** Creates a staff account. Callers are responsible for authorization. */
export async function insertStaff(db: Db, input: unknown): Promise<StaffRecordDto> {
  const { password, department, reportsToId, ...values } = parse(staffCreate, input);
  return db.transaction(async (tx) => {
    const team = await teamFor(
      tx,
      values.role,
      { department: null, reportsToId: null },
      { department, reportsToId },
    );
    const [staff] = await tx
      .insert(staffUsers)
      .values({ ...values, ...team })
      .onConflictDoNothing()
      .returning(columns);
    if (!staff) throw new AppError(409, "Someone already has that email address");
    await setPassword(tx, staff.id, password);
    return staff;
  });
}

export async function createStaff(db: Db, actor: StaffDto, input: unknown) {
  requireAdmin(actor);
  return insertStaff(db, input);
}

/** Saves changes to an account. Callers are responsible for authorization. */
export async function saveStaff(db: Db, staffId: string, input: unknown): Promise<StaffRecordDto> {
  const { password, department, reportsToId, ...values } = parse(staffUpdate, input);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select(columns)
      .from(staffUsers)
      .where(eq(staffUsers.id, staffId))
      .for("update");
    if (!current) throw new AppError(404, "Staff member not found");
    const role = values.role ?? current.role;
    const team = await teamFor(tx, role, current, { department, reportsToId }, staffId);

    const [staff] = await tx
      .update(staffUsers)
      .set({ ...values, ...team, updatedAt: new Date() })
      .where(eq(staffUsers.id, staffId))
      .returning(columns);
    // Someone who changes role may no longer be able to lead the people under them.
    if (role !== current.role) {
      const reports = await tx.select(columns).from(staffUsers).where(eq(staffUsers.reportsToId, staffId));
      for (const report of reports) {
        if (headRolesFor(report.role, report.department).includes(role)) continue;
        await tx.update(staffUsers).set({ reportsToId: null }).where(eq(staffUsers.id, report.id));
      }
    }
    if (password) await setPassword(tx, staffId, password);
    return staff;
  });
}

export async function updateStaff(db: Db, actor: StaffDto, id: string, input: unknown) {
  requireAdmin(actor);
  const values = parse(staffUpdate, input);
  const staffId = parseId(id);
  // Stops the last admin from locking everyone out.
  if (staffId === actor.id && (values.isActive === false || (values.role && !isAdmin(values.role)))) {
    throw new AppError(400, "You cannot remove your own admin access");
  }
  return db.transaction(async (tx) => {
    const staff = await saveStaff(tx, staffId, input);
    // A deactivated account or a reset password signs that person out everywhere.
    if (values.isActive === false || (values.password && staffId !== actor.id)) {
      await tx.delete(sessions).where(eq(sessions.userId, staffId));
    }
    return staff;
  });
}
