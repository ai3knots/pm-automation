// Shared set-up for tests that use the database in TEST_DATABASE_URL.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TransactionRollbackError } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { createDb, createPool, type Db } from "../src/db/client";
import { handoffs } from "../src/db/schema";
import { COVER_CHECKS, type StaffDto, type StaffRole } from "../src/lib/domain";
import { needsDepartment } from "../src/lib/roles";
import { getClientWork } from "../src/server/client-tasks";
import { saveBrief } from "../src/server/briefs";
import { createLead } from "../src/server/leads";
import { createProject, updateProject } from "../src/server/projects";
import { reviewClientWork } from "../src/server/reviews";
import { insertStaff } from "../src/server/staff";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
// Whoever may be emailed or rung on this machine has no say in what tests expect.
delete process.env.EMAIL_ALLOWLIST;
delete process.env.CALL_ALLOWLIST;
// Files made by tests stay out of the folder holding real ones.
process.env.ATTACHMENTS_DIR = join(tmpdir(), "pm-automation-test-files");

export const password = "a-long-test-password";

/** Call at the top of a test file. Returns a runner that rolls every test back. */
export function setupTestDb() {
  let pool: Pool;
  beforeAll(() => {
    if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set.");
    pool = createPool(process.env.TEST_DATABASE_URL);
  });
  afterAll(() => pool?.end());

  return async function rolledBack(test: (db: Db) => Promise<void>) {
    try {
      await createDb(pool).transaction(async (tx) => {
        await test(tx);
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }
  };
}

// Short names for the roles most tests only need one of.
const SHORT = { admin: "ceo", pm: "project_manager_sales", am: "upseller" } as const;

export function addStaff(db: Db, as: StaffRole | keyof typeof SHORT, extra: object = {}) {
  const role: StaffRole = as in SHORT ? SHORT[as as keyof typeof SHORT] : (as as StaffRole);
  return insertStaff(db, {
    name: `Test ${as}`,
    email: `${randomUUID()}@example.com`,
    role,
    password,
    ...(needsDepartment(role) ? { department: "writing" } : {}),
    ...extra,
  });
}

/** Takes client work's current version through internal review and marks it sent. */
export async function sendToClient(db: Db, taskId: string, sent: object = {}) {
  const admin = await addStaff(db, "admin");
  const { version, type } = await getClientWork(db, taskId);
  const step = (values: object) =>
    reviewClientWork(db, admin, taskId, { version, ...values });
  const checks = Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true]));
  await step({ action: "submit" });
  await step({ action: "approve", ...(type === "cover" ? { checks } : {}) });
  return step({ action: "send", ...sent });
}

/** Records the client's approval of client work that is with them. */
export async function approveByClient(db: Db, taskId: string) {
  const staff = await addStaff(db, "am");
  const { version } = await getClientWork(db, taskId);
  return reviewClientWork(db, staff, taskId, {
    action: "client_approve",
    version,
    channel: "email",
  });
}

export async function addProject(db: Db, bookTitle = "Test Book") {
  const pm = await addStaff(db, "pm");
  const client = await createLead(db, pm, { name: "Test Client", paid: true });
  const project = await createProject(db, pm, { clientId: client.id, bookTitle });
  return { pm, client, project };
}

/** A project whose PM is the person who created it. */
export async function addManagedProject(db: Db, bookTitle = "Test Book") {
  const added = await addProject(db, bookTitle);
  const project = await updateProject(db, added.pm, added.project.id, { pmId: added.pm.id });
  return { ...added, project };
}

/** What a brief-gathering call waits for: a confirmed handoff and a form the client has been sent. */
export async function readyForBriefs(db: Db, pm: StaffDto, projectId: string) {
  await db
    .insert(handoffs)
    .values({ projectId, status: "confirmed", confirmedById: pm.id, confirmedAt: new Date() });
  await saveBrief(db, pm, projectId, "cover_design", { status: "sent" });
}

/** The homework a welcome call waits for: a confirmed handoff and the first dates. */
export async function readyForWelcome(db: Db, pm: StaffDto, projectId: string) {
  await db
    .insert(handoffs)
    .values({ projectId, status: "confirmed", confirmedById: pm.id, confirmedAt: new Date() });
  for (const type of ["editorial_review", "cover"] as const) {
    await addClientWork(db, pm, projectId, { type, dueDate: "2031-03-01" });
  }
}
