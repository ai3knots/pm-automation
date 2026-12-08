// Adds the demo data in scripts/demo-data.ts to the database in DATABASE_URL.
//
//   npm run db:seed:demo -- [--dry-run] [--owner you@example.com]
//
// It only adds, all or nothing, and does nothing the second time, except to give
// older demo data the examples added since. The timeline cannot be deleted, so to
// remove the demo data you restore or rebuild the database.
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { TransactionRollbackError } from "drizzle-orm";

import { createDb, createPool, type Db } from "../src/db/client";
import { STAGE_LABELS, type StaffDto } from "../src/lib/domain";
import { needsYou } from "../src/lib/queue";
import { isAdmin, ROLE_LABELS } from "../src/lib/roles";
import { TASK_STAGE_LABELS } from "../src/lib/task-board";
import { listBoardProjects, listClientTasks } from "../src/server/boards";
import { getMyWork } from "../src/server/my-work";
import { findStaffByEmail, listStaff } from "../src/server/staff";
import {
  DEMO_STAFF,
  DEMO_TEAM,
  requireLocalDatabase,
  seedDemo,
  seedDemoAgent,
  seedDemoBoards,
  seedDemoCallPrep,
  seedDemoComments,
  seedDemoFiles,
  seedDemoFinishing,
  seedDemoHealth,
  seedDemoLeads,
  seedDemoProjectDetails,
  seedDemoTaskCards,
  seedDemoTeam,
} from "./demo-data";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

async function findOwner(db: Db, email: string | undefined): Promise<StaffDto> {
  if (email) {
    const found = await findStaffByEmail(db, email);
    if (!found) throw new Error(`There is no staff account for ${email}.`);
    return found;
  }
  const admins = (await listStaff(db)).filter((s) => isAdmin(s.role) && s.isActive);
  if (admins.length === 1) return admins[0];
  throw new Error(
    admins.length === 0
      ? "Create your admin account first: npm run staff:create"
      : "There are several admins. Say which is you: --owner you@example.com",
  );
}

/** What there is to look at, counted the way the screens count it. */
async function summary(db: Db, owner: StaffDto) {
  const count = <T extends string>(values: T[], labels: Record<T, string>) =>
    (Object.keys(labels) as T[])
      .map((key) => `${labels[key]} ${values.filter((v) => v === key).length}`)
      .join(", ");
  const projects = (await listBoardProjects(db, owner)).filter(
    ({ project }) => project.state === "active" || project.state === "on_hold",
  );
  const { tasks: clientWork } = await listClientTasks(db, owner);
  const work = await getMyWork(db, owner);
  return [
    `Live projects by stage: ${count(projects.map((p) => p.project.stage), STAGE_LABELS)}`,
    `Live client work by stage: ${count(clientWork.map((t) => t.stage), TASK_STAGE_LABELS)}`,
    `My work for ${owner.name}: ${needsYou(work).length} in "Needs you", ${work.tasks.length} unfinished cards, ${work.projects.length} projects`,
  ].join("\n");
}

async function main() {
  const { values } = parseArgs({
    options: { "dry-run": { type: "boolean" }, owner: { type: "string" } },
  });
  const target = requireLocalDatabase(process.env.DATABASE_URL, process.env.NODE_ENV);
  const password = process.env.DEMO_PASSWORD || randomBytes(12).toString("base64url");
  // Rolling back does not unwrite a file, so a dry run puts its files somewhere to be thrown away.
  const scratch = values["dry-run"] ? mkdtempSync(join(tmpdir(), "pm-demo-dry-run-")) : null;
  if (scratch) process.env.ATTACHMENTS_DIR = scratch;
  const pool = createPool();
  try {
    const db = createDb(pool);
    const owner = await findOwner(db, values.owner);
    let added = false;
    let toppedUp = false;
    let newTeam = false;
    let report = "";
    try {
      await db.transaction(async (tx) => {
        added = await seedDemo(tx, owner, password);
        if (!added) {
          const health = await seedDemoHealth(tx, owner);
          newTeam = await seedDemoTeam(tx, owner, password);
          const details = await seedDemoProjectDetails(tx, owner);
          const cards = await seedDemoTaskCards(tx);
          const boards = await seedDemoBoards(tx);
          const prepared = await seedDemoCallPrep(tx, owner);
          // After the team, whose people the calls' cards are given to.
          const calls = await seedDemoAgent(tx, owner);
          const talk = await seedDemoComments(tx, owner);
          const files = await seedDemoFiles(tx);
          const leads = await seedDemoLeads(tx);
          const rest = await seedDemoFinishing(tx, owner);
          toppedUp = [health, newTeam, details, cards, boards, prepared, calls, talk, files, leads, rest].some(
            Boolean,
          );
        }
        report = await summary(tx, owner);
        if (values["dry-run"]) tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }

    if (!added && !toppedUp) {
      console.log(`The demo data is already in ${target}. Nothing was changed.`);
      return;
    }
    console.log(report);
    if (values["dry-run"]) {
      console.log(`\nDry run: nothing was saved to ${target}.`);
      return;
    }
    console.log(
      added ? `\nDemo data added to ${target}.` : `\nNewer examples added to the demo data in ${target}.`,
    );
    const accounts = [
      ...(added ? Object.values(DEMO_STAFF).filter((p) => p !== DEMO_STAFF.sam) : []),
      ...(added || newTeam ? Object.values(DEMO_TEAM) : []),
    ];
    if (accounts.length === 0) return;
    console.log("Sign in as yourself, or as one of these new accounts to see the other roles:");
    for (const person of accounts) console.log(`  ${person.email}  (${ROLE_LABELS[person.role]})`);
    console.log(
      process.env.DEMO_PASSWORD
        ? "Their password is the one in DEMO_PASSWORD."
        : `Their password, shown only now: ${password}`,
    );
  } finally {
    await pool.end();
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
