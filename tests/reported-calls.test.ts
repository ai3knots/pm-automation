// Calls people had with the client outside the CRM and told us about in a comment on a card.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { agentProposals, comments, tasks, timelineEntries } from "../src/db/schema";
import { textComment } from "../src/lib/comment-doc";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { setMaster } from "../src/server/ai/autopilot";
import type { AnyHarnessTool } from "../src/server/ai/harness/types";
import { projectWriteTools } from "../src/server/ai/harness/write-tools";
import { askForCallReports } from "../src/server/ai/reported-calls";
import { getClientHistory } from "../src/server/client-history";
import { addComment, listComments } from "../src/server/comments";
import { updateProject } from "../src/server/projects";
import { createTask, updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };
const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am", { name: "Marcus Test" });
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await setMaster(db, await addStaff(db, "admin"), { enabled: true });
  const card = await createTask(db, made.pm, made.project.id, {
    title: "Answer the client: is a website included?",
    estimatedHours: 1,
    priority: "medium",
    ownerId: am.id,
  });
  return { ...made, am, card };
}
type Made = Awaited<ReturnType<typeof setUp>>;

function use(db: Db, { project, pm, am }: Made, name: string, args: object) {
  const tool = projectWriteTools({ projectId: project.id, pmId: pm.id, amId: am.id, unverifiedSource: false }).find(
    (t) => t.name === name,
  ) as AnyHarnessTool;
  return tool.execute(
    {
      db,
      runId: "00000000-0000-4000-8000-000000000000",
      agent: "client_agent",
      projectId: project.id,
      stepIndex: 0,
      now: new Date(),
      env: ENV,
    },
    tool.schema.parse(args),
  );
}

async function say(db: Db, made: Made, text: string, at = new Date()) {
  await addComment(db, made.am, made.card.id, { body: textComment([{ type: "text", text }]) });
  const [row] = (await db.select().from(comments).where(eq(comments.taskId, made.card.id))).filter(
    (c) => c.authorType === "staff" && JSON.stringify(c.body).includes(text),
  );
  await db.update(comments).set({ createdAt: at }).where(eq(comments.id, row.id));
  return row.id;
}

const report = (commentId: string, extra: object = {}) => ({
  commentId,
  kind: "call",
  calledOn: null,
  calledAt: null,
  discussed: "The client wants an author website.",
  agreed: ["A five-page website"],
  price: "$1,800",
  deadline: null,
  stillOpen: ["Whether we can buy the domain name"],
  unclear: ["When is it needed?", "Who writes the text?"],
  corrects: false,
  ...extra,
});

const callsOf = (db: Db, projectId: string) =>
  db
    .select()
    .from(timelineEntries)
    .where(and(eq(timelineEntries.projectId, projectId), eq(timelineEntries.kind, "call")));

describe("a call reported in a comment", () => {
  it("goes into the client's history once, and is answered under the comment, also on a closed card", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client. 5-page website agreed at $1800.");
      await updateTask(db, made.pm, made.card.id, { stage: "completed" });
      expect(await use(db, made, "log_reported_call", report(said))).toMatchObject({ ok: true, verdict: "execute" });
      expect(await use(db, made, "log_reported_call", report(said))).toMatchObject({ ok: false });

      const calls = await callsOf(db, made.project.id);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ recordedByType: "ai", taskId: made.card.id });
      expect(calls[0].summary).toContain("Marcus Test reported a call with the client on ");

      const answers = await db.select().from(comments).where(eq(comments.parentId, said));
      expect(answers).toHaveLength(1);
      const answer = JSON.stringify(answers[0].body);
      expect(answer).toContain('"- When is it needed?"');
      expect(answer).toContain('"- Who writes the text?"');
      expect(calls[0].summary).toContain("Still open: Whether we can buy the domain name.");
      const history = await getClientHistory(db, made.pm, made.client.id, {});
      expect(JSON.stringify(history)).toContain("reported a call with the client");
    }));

  it("is refused when the price was never written, or the comment is on another book", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client about the website.");
      expect(await use(db, made, "log_reported_call", report(said))).toMatchObject({ ok: false });
      const other = await addManagedProject(db, "Another Book");
      expect(
        await use(db, { ...made, project: other.project }, "log_reported_call", report(said, { price: null })),
      ).toMatchObject({ ok: false });
      expect(await callsOf(db, made.project.id)).toHaveLength(0);
    }));

  it("is dated when the call was, not when the comment was written", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const today = inDays(0);
      const said = await say(db, made, "Called at 4 pm, agreed $1800.", new Date(`${inDays(-1)}T19:25:00Z`));
      for (const wrong of [{ calledAt: "21:00" }, { calledOn: today }, { calledOn: inDays(-40) }]) {
        expect(await use(db, made, "log_reported_call", report(said, wrong))).toMatchObject({ ok: false });
      }
      await use(db, made, "log_reported_call", report(said, { calledAt: "16:00" }));
      const [call] = await callsOf(db, made.project.id);
      expect(call.occurredAt.toISOString()).toBe(`${inDays(-1)}T16:00:00.000Z`);
      expect(call.summary).toContain("16:00");
    }));

  it("is replaced by a later correction", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const first = await say(db, made, "Called the client, agreed $1800.");
      expect(await use(db, made, "log_reported_call", report(first, { corrects: true }))).toMatchObject({ ok: false });
      await use(db, made, "log_reported_call", report(first));
      const second = await say(db, made, "Sorry, it was $1500.");
      expect(
        await use(db, made, "log_reported_call", report(second, { price: "$1,500", corrects: true })),
      ).toMatchObject({ ok: true });
      const calls = await callsOf(db, made.project.id);
      const old = calls.find((c) => !c.correctsEntryId)!;
      expect(calls.find((c) => c.correctsEntryId)).toMatchObject({ correctsEntryId: old.id });
      const history = JSON.stringify(await getClientHistory(db, made.pm, made.client.id, {}));
      expect(history).toContain("$1,500");
      expect(history).not.toContain("$1,800");
    }));
});

describe("new production work", () => {
  const website = {
    title: "Author website",
    description: "A five-page website for the author.",
    department: "websites",
    dueDate: inDays(30),
    priority: "medium",
    rationale: "Agreed on a call.",
    evidence: ["Comment by the account manager"],
  };

  it("is suggested for the head of the department, and made only once a person approves", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await addStaff(db, "development_head");
      expect(await use(db, made, "suggest_production_card", website)).toMatchObject({ ok: true, verdict: "queue" });
      expect(await use(db, made, "suggest_production_card", website)).toMatchObject({ ok: false });
      const find = () =>
        db.select().from(tasks).where(and(eq(tasks.projectId, made.project.id), eq(tasks.title, website.title)));
      expect(await find()).toHaveLength(0);

      const [draft] = await db.select().from(agentProposals).where(eq(agentProposals.projectId, made.project.id));
      const { ownerId } = draft.payload as { ownerId?: string };
      expect(ownerId).toBeTruthy();
      expect((await listProposals(db, made.pm, undefined)).some((p) => p.title.includes(website.title))).toBe(true);
      await decideProposal(db, made.pm, draft.id, { decision: "approve" });
      expect(await find()).toMatchObject([{ assigneeId: ownerId, dueDate: website.dueDate }]);
    }));

  it("never carries a price", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      expect(
        await use(db, made, "suggest_production_card", { ...website, description: "A website for $1,800." }),
      ).toMatchObject({ ok: false });
    }));
});

describe("a closed card to speak to the client", () => {
  const close = (db: Db, made: Made) => updateTask(db, made.am, made.card.id, { stage: "completed" });
  const later = minutesFromNow(30);

  it("is asked about once, and not straight away", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await close(db, made);
      const asked = async () =>
        (await listComments(db, made.pm, made.card.id)).filter((c) => c.authorType === "ai").length;
      await askForCallReports(db, new Date(), ENV);
      expect(await asked()).toBe(0);
      await askForCallReports(db, later, ENV);
      await askForCallReports(db, later, ENV);
      expect(await asked()).toBe(1);
    }));

  it("is not asked about when the call was logged, or a comment is still to be read", () =>
    rolledBack(async (db) => {
      for (const log of [true, false]) {
        const made = await setUp(db);
        const said = await say(db, made, "Called the client, agreed $1800.");
        if (log) await use(db, made, "log_reported_call", report(said));
        await close(db, made);
        const before = (await db.select().from(comments).where(eq(comments.taskId, made.card.id))).length;
        await askForCallReports(db, later, ENV);
        expect(await db.select().from(comments).where(eq(comments.taskId, made.card.id))).toHaveLength(before);
      }
    }));
});
