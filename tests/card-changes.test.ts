// What the project agent may do to cards, and what the rules keep from it.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { agentProposals, aiActions, comments, emails, tasks, timelineEntries } from "../src/db/schema";
import { undoAiAction } from "../src/server/ai/actions";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import type { AnyHarnessTool } from "../src/server/ai/harness/types";
import { projectWriteTools } from "../src/server/ai/harness/write-tools";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { listComments, listMyMentions } from "../src/server/comments";
import { updateProject } from "../src/server/projects";
import { createTask } from "../src/server/tasks";
import { addManagedProject, addStaff, sendToClient, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// 2026-11-04 is a Wednesday. All times are UTC, which is the business zone here.
const NOW = new Date("2026-11-04T10:00:00Z");
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

const why = { rationale: "Something new arrived.", evidence: ["Email from the client"] };
const NEW_CARD = {
  title: "Check the cover answers the client sent",
  description: "The client replied with cover preferences.",
  priority: "medium",
  estimatedHours: 0.5,
  dueDate: "2026-11-10",
  relatedCardId: null,
  owner: "pm",
  ...why,
};

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await setMaster(db, admin, { enabled: true });
  return { ...made, am, admin };
}
type Made = Awaited<ReturnType<typeof setUp>>;

const toolsFor = ({ project, pm, am }: Made, unverifiedSource = false) =>
  projectWriteTools({ projectId: project.id, pmId: pm.id, amId: am.id, unverifiedSource });

/** Calls one of the agent's card tools as a run would. */
function use(db: Db, made: Made, name: string, args: object, unverified = false) {
  const tool = toolsFor(made, unverified).find((t) => t.name === name) as AnyHarnessTool;
  return tool.execute(
    {
      db,
      runId: "00000000-0000-4000-8000-000000000000",
      agent: "client_agent",
      projectId: made.project.id,
      stepIndex: 0,
      now: NOW,
      env: ENV,
    },
    tool.schema.parse(args),
  );
}

const actionsOf = (db: Db, projectId: string) => db.select().from(aiActions).where(eq(aiActions.projectId, projectId));
const cardsOf = (db: Db, projectId: string) => db.select().from(tasks).where(eq(tasks.projectId, projectId));
const draftsOf = (db: Db, projectId: string) =>
  db.select().from(agentProposals).where(eq(agentProposals.projectId, projectId));

async function internalCard(db: Db, actor: Made["pm"], projectId: string, extra: object = {}) {
  return createTask(db, actor, projectId, {
    title: "Prepare the files",
    estimatedHours: 1,
    priority: "medium",
    ownerId: actor.id,
    startDate: "2026-11-05",
    dueDate: "2026-11-12",
    ...extra,
  });
}

describe("what the agent may ask for", () => {
  it("has no way to approve, complete, delete or name an owner", () =>
    rolledBack(async (db) => {
      const tools = toolsFor(await setUp(db));
      const update = tools.find((t) => t.name === "update_card")!.schema;
      for (const extra of [{ stage: "published" }, { stage: "cancelled" }, { stage: "review" }, { assigneeId: "y" }]) {
        expect(update.safeParse({ cardId: "x", ...extra, ...why }).success).toBe(false);
      }
      const create = tools.find((t) => t.name === "create_card")!.schema;
      expect(create.safeParse({ ...NEW_CARD, owner: "someone-else-id" }).success).toBe(false);
      expect(tools.map((t) => t.name).filter((n) => /complete|delete|approve/.test(n))).toEqual([]);
    }));
});

describe("work the client wants changed", () => {
  const back = { stage: "revisions", ...why };

  it("is suggested for Revisions, and moves only once the PM approves", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const cover = await addClientWork(db, made.pm, made.project.id, { type: "cover", dueDate: "2026-11-20" });
      await sendToClient(db, cover.id);
      expect(await use(db, made, "update_card", { cardId: cover.id, ...back })).toMatchObject({ ok: true, verdict: "queue" });
      const stage = async () => (await db.select().from(tasks).where(eq(tasks.id, cover.id)))[0].stage;
      expect(await stage()).toBe("waiting");

      // Asked for again while it waits, it is still one suggestion.
      await use(db, made, "update_card", { cardId: cover.id, ...back });
      const drafts = await draftsOf(db, made.project.id);
      expect(drafts).toHaveLength(1);
      expect((await listProposals(db, made.pm, undefined)).map((p) => p.title)).toContain("Move to Revisions: Cover");

      await decideProposal(db, made.pm, drafts[0].id, { decision: "approve" });
      expect(await stage()).toBe("revisions");
    }));

  it("is suggested for Completed once they approve it, and closes only when the PM agrees", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const cover = await addClientWork(db, made.pm, made.project.id, { type: "cover", dueDate: "2026-11-20" });
      await sendToClient(db, cover.id);
      const done = { stage: "completed", ...why };
      expect(await use(db, made, "update_card", { cardId: cover.id, ...done })).toMatchObject({ ok: true, verdict: "queue" });
      const stage = async () => (await db.select().from(tasks).where(eq(tasks.id, cover.id)))[0].stage;
      expect(await stage()).toBe("waiting");
      expect((await listProposals(db, made.pm, undefined)).map((p) => p.title)).toContain("Move to Completed: Cover");
      const [draft] = await draftsOf(db, made.project.id);
      await decideProposal(db, made.pm, draft.id, { decision: "approve" });
      expect(await stage()).toBe("completed");
    }));

  it("is not suggested for work the client does not have", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const cover = await addClientWork(db, made.pm, made.project.id, { type: "cover", dueDate: "2026-11-20" });
      const internal = await internalCard(db, made.pm, made.project.id);
      for (const cardId of [cover.id, internal.id]) {
        for (const stage of ["revisions", "completed"]) {
          expect(await use(db, made, "update_card", { cardId, ...why, stage })).toMatchObject({ ok: false, verdict: "drop" });
        }
      }
      expect(await draftsOf(db, made.project.id)).toHaveLength(0);
    }));
});

describe("an email nobody could verify", () => {
  it("moves no card by itself: the change waits for a person", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const card = await internalCard(db, made.pm, made.project.id);
      expect(await use(db, made, "update_card", { cardId: card.id, dueDate: "2026-11-16", ...why }, true)).toMatchObject({
        verdict: "queue",
      });
      expect((await db.select().from(tasks).where(eq(tasks.id, card.id)))[0].dueDate).toBe("2026-11-12");
    }));
});

describe("adding a card", () => {
  it("adds an internal card for the PM, says the AI added it, and can be undone", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project, pm } = made;
      expect(await use(db, made, "create_card", NEW_CARD)).toMatchObject({ ok: true, verdict: "execute" });
      const [card] = (await cardsOf(db, project.id)).filter((c) => c.title === NEW_CARD.title);
      expect(card).toMatchObject({ assigneeId: pm.id, clientType: null, stage: "todo", dueDate: "2026-11-10" });
      expect(card.description).toContain("Added by the AI assistant");
      const [entry] = await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, card.id));
      expect(entry).toMatchObject({ recordedByType: "ai" });

      const [action] = await actionsOf(db, project.id);
      expect(action).toMatchObject({ kind: "card_changes", decision: "executed" });
      await undoAiAction(db, pm, action.id);
      const [undone] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      expect(undone.stage).toBe("cancelled");
      await expect(undoAiAction(db, pm, action.id)).rejects.toMatchObject({ status: 409 });
    }));

  it("waits when the kind is set to suggest", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await setMode(db, made.admin, "card_changes", { mode: "suggest" });
      expect(await use(db, made, "create_card", NEW_CARD)).toMatchObject({ verdict: "queue" });
      expect((await cardsOf(db, made.project.id)).some((c) => c.title === NEW_CARD.title)).toBe(false);
      const [draft] = await draftsOf(db, made.project.id);
      expect(draft.payload).toMatchObject({ kind: "task_suggestion", title: NEW_CARD.title });
    }));

  it("stops a card that is a copy, has a past date, or holds sensitive details", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project, pm } = made;
      await internalCard(db, pm, project.id);
      for (const card of [
        { ...NEW_CARD, title: "prepare the files " },
        { ...NEW_CARD, title: "Send the proofs", dueDate: "2026-10-01" },
        { ...NEW_CARD, title: "Note the login", description: "Password: hunter2 for the account" },
      ]) {
        expect(await use(db, made, "create_card", card)).toMatchObject({ ok: false, verdict: "drop" });
      }
      expect((await cardsOf(db, project.id)).filter((c) => c.title !== "Prepare the files")).toHaveLength(0);
      expect((await actionsOf(db, project.id)).every((a) => a.decision === "dropped")).toBe(true);
    }));

  it("adds at most three cards to one book in a day, then leaves the rest for a person", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project } = made;
      for (const n of ["One", "Two", "Three", "Four"]) {
        await use(db, made, "create_card", { ...NEW_CARD, title: `Card ${n}` });
      }
      expect((await cardsOf(db, project.id)).filter((c) => c.title.startsWith("Card "))).toHaveLength(3);
      const waiting = await draftsOf(db, project.id);
      expect(waiting).toHaveLength(1);
      expect(waiting[0].payload).toMatchObject({ kind: "task_suggestion", title: "Card Four" });
    }));
});

describe("changing dates and stages", () => {
  const change = (cardId: string, extra: object) => ({ cardId, ...extra, ...why });

  it("moves an internal card's dates and stage, records the old values, and can be undone", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project, pm } = made;
      const card = await internalCard(db, pm, project.id);
      await use(db, made, "update_card", change(card.id, { startDate: "2026-11-06", dueDate: "2026-11-16", stage: "in_progress" }));

      const [after] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      expect(after).toMatchObject({ startDate: "2026-11-06", dueDate: "2026-11-16", stage: "in_progress" });
      const [entry] = (await db.select().from(timelineEntries).where(eq(timelineEntries.taskId, card.id))).filter(
        (e) => e.recordedByType === "ai",
      );
      expect(entry.changes).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "dueDate", from: "2026-11-12", to: "2026-11-16" })]),
      );

      const [action] = await actionsOf(db, project.id);
      // A person's later work is never overwritten.
      await db.update(tasks).set({ dueDate: "2026-11-20" }).where(eq(tasks.id, card.id));
      await expect(undoAiAction(db, pm, action.id)).rejects.toMatchObject({ status: 409 });
      await db.update(tasks).set({ dueDate: "2026-11-16" }).where(eq(tasks.id, card.id));
      await undoAiAction(db, pm, action.id);
      expect(await db.select().from(tasks).where(eq(tasks.id, card.id))).toMatchObject([
        { startDate: "2026-11-05", dueDate: "2026-11-12", stage: "todo" },
      ]);
    }));

  it("keeps to cards on this book that are still open", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project, pm } = made;
      const waiting = await internalCard(db, pm, project.id, { title: "Waiting card" });
      await db.update(tasks).set({ stage: "waiting" }).where(eq(tasks.id, waiting.id));
      const done = await internalCard(db, pm, project.id, { title: "Done card" });
      await db.update(tasks).set({ stage: "completed" }).where(eq(tasks.id, done.id));
      const other = await addManagedProject(db, "Another Book");
      const foreign = await internalCard(db, other.pm, other.project.id, { title: "Elsewhere" });

      for (const args of [
        change(waiting.id, { stage: "in_progress" }),
        change(done.id, { dueDate: "2026-11-20" }),
        change(foreign.id, { dueDate: "2026-11-20" }),
        change("00000000-0000-4000-8000-000000000000", { dueDate: "2026-11-20" }),
      ]) {
        expect(await use(db, made, "update_card", args)).toMatchObject({ ok: false, verdict: "drop" });
      }
      expect((await actionsOf(db, project.id)).every((a) => a.decision === "dropped")).toBe(true);
      const [unchanged] = await db.select().from(tasks).where(eq(tasks.id, foreign.id));
      expect(unchanged.dueDate).toBe("2026-11-12");
    }));

  it("moves a date the client was told earlier by itself, but later only with approval", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project, pm } = made;
      const work = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2026-11-20" });
      const dueDate = async () => (await db.select().from(tasks).where(eq(tasks.id, work.id)))[0].dueDate;

      // Earlier: allowed.
      await use(db, made, "update_card", change(work.id, { dueDate: "2026-11-18" }));
      expect(await dueDate()).toBe("2026-11-18");

      // Later: not by itself. It waits in the Agent inbox, with what it would change.
      await use(db, made, "update_card", change(work.id, { dueDate: "2026-11-27" }));
      expect(await dueDate()).toBe("2026-11-18");
      const [proposal] = await draftsOf(db, project.id);
      expect(proposal.payload).toMatchObject({ kind: "card_change", taskId: work.id, changes: { dueDate: "2026-11-27" } });

      // Approving it is a person making the change.
      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(await dueDate()).toBe("2026-11-27");
    }));

  it("leaves a card alone that it already changed today", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { project, pm } = made;
      const card = await internalCard(db, pm, project.id);
      await use(db, made, "update_card", change(card.id, { dueDate: "2026-11-14" }));
      await use(db, made, "update_card", change(card.id, { dueDate: "2026-11-30" }));
      expect((await db.select().from(tasks).where(eq(tasks.id, card.id)))[0].dueDate).toBe("2026-11-14");
      expect(await draftsOf(db, project.id)).toHaveLength(1);
    }));
});

describe("commenting on a card", () => {
  it("keeps only real sources, tags the owner, can be undone, and waits when set to suggest", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const { pm, am, admin, project } = made;
      const designer = await addStaff(db, "employee", { name: "Ivy Designer" });
      const cover = await addClientWork(db, pm, project.id, { type: "cover", ownerId: designer.id });
      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "client@example.invalid",
          subject: "Cover note",
          body: "Please make the sky a bit warmer.",
          messageId: "<cover-note@example.invalid>",
          senderVerified: true,
          projectId: project.id,
          occurredAt: new Date(NOW.getTime() - 2 * 3_600_000),
        })
        .returning();

      await use(db, made, "comment_card", {
        cardId: cover.id,
        message: "Client asked for a warmer sky on the cover.",
        mentions: ["owner", "am"],
        sources: [
          { kind: "email", emailId: mail.id, quote: "warmer" },
          // A made-up source must be dropped.
          { kind: "call", sessionId: "00000000-0000-4000-8000-000000000000" },
        ],
        ...why,
      });

      const list = await listComments(db, pm, cover.id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        authorType: "ai",
        sources: [{ kind: "email", emailId: mail.id, quote: "warmer" }],
      });
      expect((await listMyMentions(db, designer)).map((m) => m.commentId)).toEqual([list[0].id]);
      expect((await listMyMentions(db, am)).map((m) => m.commentId)).toEqual([list[0].id]);

      const [action] = await actionsOf(db, project.id);
      await undoAiAction(db, pm, action.id);
      expect(await listComments(db, pm, cover.id)).toEqual([]);

      await setMode(db, admin, "card_changes", { mode: "suggest" });
      await use(db, made, "comment_card", { cardId: cover.id, message: "Use serif font on the title.", ...why });
      const [proposal] = await draftsOf(db, project.id);
      expect(proposal.payload).toMatchObject({ kind: "card_comment", taskId: cover.id });
      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(await listComments(db, pm, cover.id)).toHaveLength(1);
      expect(await db.select().from(comments).where(eq(comments.taskId, cover.id))).toHaveLength(1);
    }));
});

describe("a flag about what sales promised", () => {
  it("becomes a card the ERP is never sent, unlike other suggested work", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      const evidence = ["Email from the client"];
      const rows = await db
        .insert(agentProposals)
        .values([
          { source: "system", projectId: project.id, payload: { kind: "scope_flag", title: "Third cover", detail: "Not in the plan", evidence, category: "scope", severity: "high" } as never },
          { source: "system", projectId: project.id, payload: { kind: "task_suggestion", title: "Build the website", description: "Three pages", reason: "Agreed", evidence, priority: "medium" } as never },
        ])
        .returning({ id: agentProposals.id });
      for (const { id } of rows) await decideProposal(db, pm, id, { decision: "approve" });
      const cards = await db.select({ title: tasks.title, internal: tasks.internal }).from(tasks).where(eq(tasks.projectId, project.id));
      expect(cards).toContainEqual({ title: "Confirm with sales: Third cover", internal: true });
      expect(cards).toContainEqual({ title: "Build the website", internal: false });
    }));
});
