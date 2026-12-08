// The demo data has to keep working as the rules change, and keep covering the
// states it is there to show.
import { describe, expect, it } from "vitest";

import {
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
} from "../scripts/demo-data";
import type { Db } from "../src/db/client";
import { agentProposals, agentSessions, briefs } from "../src/db/schema";
import { DELIVERABLE_STATUSES, PROJECT_STAGES, PROJECT_STATES } from "../src/lib/domain";
import { BRIEF_STATUSES } from "../src/lib/intake";
import { needsYou } from "../src/lib/queue";
import { departmentsLedBy, STAFF_ROLES } from "../src/lib/roles";
import { isClosedStage, TASK_PRIORITIES, TASK_STAGES } from "../src/lib/task-board";
import { getInbox } from "../src/server/agent/inbox";
import { callReadiness } from "../src/server/agent/readiness";
import { getDoNotCall } from "../src/server/do-not-call";
import { listBoardProjects } from "../src/server/boards";
import { listDeliverables } from "../src/server/deliverables";
import { getHandoff } from "../src/server/handoff";
import { getProjectHealth } from "../src/server/health";
import { listLeadHistory, listLeads } from "../src/server/leads";
import { getMyWork } from "../src/server/my-work";
import { listProjects } from "../src/server/projects";
import { listStaff } from "../src/server/staff";
import { listProjectTasks } from "../src/server/tasks";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { addStaff, password, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const slow = 60_000;

async function seeded(db: Db) {
  const owner = await addStaff(db, "admin");
  expect(await seedDemo(db, owner, password)).toBe(true);
  return owner;
}

/** What the client hears about on the books still in hand. */
async function liveClientWork(db: Db) {
  const live = (await listProjects(db)).filter((p) => p.state === "active" || p.state === "on_hold");
  return listDeliverables(
    db,
    live.map((p) => p.id),
  );
}

describe("demo data", () => {
  it(
    "fills both boards and My work",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);

        const projects = (await listBoardProjects(db, owner)).map((p) => p.project);
        for (const stage of PROJECT_STAGES) expect(projects.map((p) => p.stage)).toContain(stage);
        for (const state of PROJECT_STATES) expect(projects.map((p) => p.state)).toContain(state);

        const cards = await liveClientWork(db);
        for (const status of DELIVERABLE_STATUSES) {
          expect(cards.map((d) => d.status)).toContain(status);
        }
        for (const review of [
          "awaiting_review",
          "ready_to_send",
          "returned",
          "sent",
          "client_approved",
          "client_changes",
        ]) {
          expect(cards.map((d) => d.review)).toContain(review);
        }
        for (const waitingOn of ["team", "client"]) {
          expect(cards.some((d) => d.overdue && d.waitingOn === waitingOn)).toBe(true);
        }

        const queue = needsYou(await getMyWork(db, owner));
        expect(queue.some((i) => i.overdue)).toBe(true);
        expect(queue.some((i) => i.dueToday)).toBe(true);
        expect(queue.some((i) => i.kind === "task")).toBe(true);
        expect(queue.some((i) => i.review === "awaiting_review")).toBe(true);
        expect(queue.some((i) => i.review === "ready_to_send")).toBe(true);
        expect(queue.some((i) => i.rounds)).toBe(true);
        expect(queue.some((i) => i.kind === "concern")).toBe(true);
        expect(queue.some((i) => i.kind === "proposals")).toBe(true);

        const inbox = await getInbox(db, owner);
        expect(inbox.sessions.map((s) => s.endReason).sort()).toEqual([
          "completed",
          "completed",
          "completed",
          "handed_over",
          "handed_over",
        ]);
        expect(inbox.proposals).toHaveLength(4);
        expect(inbox.flows.some((f) => f.enabled)).toBe(false);

        const ratings = (await listBoardProjects(db, owner)).map((p) => p.health.rating);
        for (const rating of ["green", "yellow", "red", null]) expect(ratings).toContain(rating);

        const mine = await listProjects(db, { mineFor: owner.id });
        expect(mine.length).toBeGreaterThan(0);
        expect(mine.length).toBeLessThan(projects.length);
      }),
    slow,
  );

  it(
    "covers the briefs, handoffs and corrected timeline entries",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);

        const statuses = (await db.select({ status: briefs.status }).from(briefs)).map((b) => b.status);
        for (const status of BRIEF_STATUSES) expect(statuses).toContain(status);

        const projects = await listProjects(db, { mineFor: owner.id });
        const named = (title: string) => projects.find((p) => p.bookTitle === title)!.id;
        const confirmed = await getHandoff(db, named("Beneath the Banyan"));
        expect(confirmed).toMatchObject({ status: "confirmed", missing: [] });
        expect(await getHandoff(db, named("Salt and Cedar"))).toMatchObject({
          status: "draft",
          missing: [],
        });
        // Its plan is finished, which still counts as having been bought.
        expect(await getHandoff(db, named("Orbit of Small Things"))).toMatchObject({
          status: "confirmed",
          missing: [],
        });
        const partial = await getHandoff(db, named("The Lighthouse Keeper’s Daughter"));
        expect(partial.missing.length).toBeGreaterThan(0);

        const banyan = named("Beneath the Banyan");
        const corrected = (await listTimeline(db, banyan)).filter((e) => e.correctedById);
        expect(corrected).toHaveLength(2);
        const told = (await getProjectStatus(db, banyan)).recentClientSafeEntries.map((e) => e.id);
        for (const entry of corrected) expect(told).not.toContain(entry.id);
      }),
    slow,
  );

  it(
    "shows suggestions approved and turned down, a call report and Do not call",
    () =>
      rolledBack(async (db) => {
        await seeded(db);
        const decided = (await db.select().from(agentProposals)).map((p) => p.status);
        expect(decided.sort()).toEqual([
          "approved",
          "approved",
          "pending",
          "pending",
          "pending",
          "pending",
          "rejected",
        ]);
        const projects = await listProjects(db);
        const named = (title: string) => projects.find((p) => p.bookTitle === title)!;
        const mornings = named("A Field Guide to Quiet Mornings");
        expect((await getDoNotCall(db, mornings.clientId)).on).toBe(true);
        const reports = (await db.select().from(agentSessions)).flatMap((s) => s.report ?? []);
        expect(reports).toHaveLength(1);
        // Approving the welcome call's rating is what put it on the book.
        const almanac = named("The Orchard Almanac");
        expect((await getProjectHealth(db, almanac.id)).rating).toBe("green");
        // One book is ready to be tried with a welcome call.
        expect((await callReadiness(db, almanac.id, "welcome_call")).ready).toBe(true);
      }),
    slow,
  );

  it(
    "adds nothing the second time",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);
        const before = await listProjects(db);
        expect(await seedDemo(db, owner, password)).toBe(false);
        expect(await seedDemoHealth(db, owner)).toBe(false);
        expect(await seedDemoAgent(db, owner)).toBe(false);
        expect(await seedDemoCallPrep(db, owner)).toBe(false);
        expect(await seedDemoTeam(db, owner, password)).toBe(false);
        expect(await seedDemoProjectDetails(db, owner)).toBe(false);
        expect(await seedDemoTaskCards(db)).toBe(false);
        expect(await seedDemoBoards(db)).toBe(false);
        expect(await seedDemoComments(db, owner)).toBe(false);
        expect(await seedDemoFiles(db)).toBe(false);
        expect(await seedDemoLeads(db)).toBe(false);
        expect(await seedDemoFinishing(db, owner)).toBe(false);
        expect(await listProjects(db)).toHaveLength(before.length);
      }),
    slow,
  );

  it(
    "has someone in every role, with tasks in some of the departments’ hands",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);
        const staff = await listStaff(db);
        for (const role of STAFF_ROLES) expect(staff.map((s) => s.role)).toContain(role);
        const ivy = staff.find((s) => s.name === "Ivy Chen")!;
        expect(staff.find((s) => s.id === ivy.reportsToId)?.role).toBe("design_head");
        const hers = (await getMyWork(db, ivy)).tasks;
        expect(hers).toHaveLength(10);
        expect(hers.some((t) => t.stage === "completed" || t.stage === "cancelled")).toBe(false);
        expect(owner.role).toBe("ceo");
      }),
    slow,
  );

  it(
    "has a board with a card in every stage, some about deliverables",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);
        const banyan = (await listProjects(db)).find((p) => p.bookTitle === "Beneath the Banyan")!;
        const cards = await listProjectTasks(db, owner, banyan.id);
        for (const stage of TASK_STAGES) expect(cards.map((c) => c.stage)).toContain(stage);
        expect(cards.some((c) => c.members.length > 0 && c.description)).toBe(true);

        // A finished card about a deliverable the client has not approved.
        const cover = cards.find((c) => c.title === "Prepare the print-ready cover file")!;
        expect(cover.stage).toBe("completed");
        const deliverable = (await liveClientWork(db)).find((d) => d.id === cover.relatedTaskId)!;
        expect(deliverable.review).not.toBe("client_approved");
      }),
    slow,
  );

  it(
    "gives every book but the empty one a board, with varied cards",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);
        const projects = await listProjects(db);
        const boards = new Map<string, Awaited<ReturnType<typeof listProjectTasks>>>();
        for (const project of projects) {
          boards.set(project.bookTitle, await listProjectTasks(db, owner, project.id));
        }
        expect([...boards].filter(([, cards]) => cards.length === 0).map(([title]) => title)).toEqual([
          "The Long Way Round",
        ]);
        for (const title of [
          "Beneath the Banyan",
          "Salt and Cedar",
          "The Clockwork Harbor",
          "Northern Table: A Winter Cookbook",
        ]) {
          for (const stage of TASK_STAGES) {
            expect(boards.get(title)!.map((c) => c.stage)).toContain(stage);
          }
        }
        const all = [...boards.values()].flat();
        for (const priority of TASK_PRIORITIES) expect(all.map((c) => c.priority)).toContain(priority);
        expect(new Set(all.map((c) => c.estimatedHours)).size).toBeGreaterThan(5);
        expect(all.filter((c) => c.startDate && c.dueDate).length).toBeGreaterThan(40);
        expect(all.filter((c) => c.relatedTaskId).length).toBeGreaterThan(15);

        // Books that are over have nothing left open.
        for (const project of projects.filter((p) => p.state === "completed" || p.state === "cancelled")) {
          expect(boards.get(project.bookTitle)!.every((c) => isClosedStage(c.stage))).toBe(true);
        }
        // Every department head owns cards.
        const staff = await listStaff(db);
        for (const head of staff.filter((s) => departmentsLedBy(s.role).length > 0)) {
          expect(all.some((c) => c.ownerId === head.id)).toBe(true);
        }
        for (const state of ["active", "on_hold", "completed", "cancelled"]) {
          expect(projects.some((p) => p.state === state && p.additionalAms.length > 0)).toBe(true);
        }
      }),
    slow,
  );

  it(
    "lets a production member read the call card they are on, and no other",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);
        const ivy = (await listStaff(db)).find((s) => s.name === "Ivy Chen")!;
        const projects = await listProjects(db);
        const callCards = async (viewer: typeof owner, title: string) => {
          const { id } = projects.find((p) => p.bookTitle === title)!;
          return (await listProjectTasks(db, viewer, id)).filter((c) => c.fromCall).map((c) => c.title);
        };
        expect(await callCards(owner, "The Clockwork Harbor")).toHaveLength(2);
        expect(await callCards(ivy, "The Clockwork Harbor")).toEqual([
          "Answer the client: When will the fold-out map be ready to look at?",
        ]);
        expect(await callCards(owner, "Beneath the Banyan")).toHaveLength(1);
        expect(await callCards(ivy, "Beneath the Banyan")).toEqual([]);
      }),
    slow,
  );

  it(
    "gives every sign-in a card, and shows a lead’s whole way to a project",
    () =>
      rolledBack(async (db) => {
        const owner = await seeded(db);
        const projects = await listProjects(db);
        const onACard = new Set<string>();
        for (const project of projects) {
          for (const card of await listProjectTasks(db, owner, project.id)) {
            for (const id of [card.ownerId, ...card.members.map((m) => m.id)]) onACard.add(id);
          }
        }
        const idle = (await listStaff(db)).filter((s) => s.isActive && !onACard.has(s.id));
        expect(idle.map((s) => s.name)).toEqual([]);
        expect(projects.filter((p) => !p.description).map((p) => p.bookTitle)).toEqual([
          "The Long Way Round",
        ]);

        const leads = await listLeads(db, owner);
        const history = async (email: string) => {
          const { id } = leads.find((l) => l.email === email)!;
          return (await listLeadHistory(db, owner, id)).map((e) => e.summary).reverse();
        };
        expect(await history("samuel@example.com")).toEqual([
          "Lead added",
          "Given to Bianca Rossi",
          "Changed notes",
          "Marked closed (paid)",
        ]);
        expect(await history("greta@example.com")).toContain("Reopened");
        expect(projects.map((p) => p.bookTitle)).toContain("Thirty Years in the Galley");
        expect(leads.some((l) => l.status === "open" && l.ownerId === null)).toBe(true);
      }),
    slow,
  );

  it("needs an admin to own it", () =>
    rolledBack(async (db) => {
      const pm = await addStaff(db, "pm");
      await expect(seedDemo(db, pm, password)).rejects.toThrow("admin");
      expect(await listProjects(db, { mineFor: pm.id })).toHaveLength(0);
    }));

  it("goes only into a database on this machine", () => {
    expect(requireLocalDatabase("postgres://u:p@localhost:5432/pm")).toBe("pm on localhost");
    expect(() => requireLocalDatabase("postgres://u:p@db.example.com/pm")).toThrow("Refusing");
    expect(() => requireLocalDatabase("postgres://u:p@localhost/pm", "production")).toThrow("Refusing");
    expect(() => requireLocalDatabase(undefined)).toThrow("DATABASE_URL");
  });
});
