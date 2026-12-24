// Calls people had with the client outside the CRM and told us about in a comment on a card.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { agentProposals, aiActions, clientQuestions, comments, emails, notifications, tasks, timelineEntries } from "../src/db/schema";
import { MAX_AI_COMMENTS_PER_DAY } from "../src/lib/ai-progress";
import { textComment } from "../src/lib/comment-doc";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { setMaster } from "../src/server/ai/autopilot";
import type { AnyHarnessTool } from "../src/server/ai/harness/types";
import { projectWriteTools } from "../src/server/ai/harness/write-tools";
import { askForCallReports } from "../src/server/ai/reported-calls";
import { getClientHistory } from "../src/server/client-history";
import { addComment, listComments } from "../src/server/comments";
import { buildAgentContext } from "../src/server/agent/context";
import { agreementsForJune, confirmFact, endFact, listFacts, openToJune, rememberFacts, resolveSource } from "../src/server/memory/facts";
import { ledgerFor } from "../src/server/memory/ledger";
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
  clientSaid: "The client wants an author website.",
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

  it("keeps the price and what still holds when something else is corrected", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const first = await say(db, made, "Called the client in the evening, website agreed at $1800, live by May.");
      await use(db, made, "log_reported_call", report(first));
      const from = await resolveSource(db, made.client.id, { kind: "comment", id: first });
      if (!from.ok) throw new Error(from.error);
      const fact = (text: string) => ({
        fact: { kind: "decision" as const, bookId: made.project.id, text },
        source: from.source,
      });
      const [price, evening] = await rememberFacts(
        db,
        made.client.id,
        [fact("The website costs $1,800."), fact("The client takes calls in the evening.")],
        { staffId: null, confirmed: false },
        new Date(),
      );
      if (!price.ok || !evening.ok) throw new Error("not remembered");

      const second = await say(db, made, "It was not in the evening. The rest is right.");
      const fix = { corrects: true };
      // Nothing is lost in silence: the agent has to say what still holds.
      expect(await use(db, made, "log_reported_call", report(second, fix))).toMatchObject({
        ok: false,
        error: expect.stringContaining(price.id),
      });
      expect(await listFacts(db, made.client.id)).toHaveLength(2);
      const earlierFacts = [
        { factId: price.id, stillTrue: true },
        { factId: evening.id, stillTrue: false },
      ];
      expect(await use(db, made, "log_reported_call", report(second, { ...fix, price: "$9", earlierFacts }))).toMatchObject({ ok: false });
      expect(await use(db, made, "log_reported_call", report(second, { ...fix, earlierFacts }))).toMatchObject({ ok: true });
      expect(await listFacts(db, made.client.id)).toMatchObject([{ id: price.id, sources: [{ id: second }] }]);
      const calls = await callsOf(db, made.project.id);
      expect(calls.find((c) => c.correctsEntryId)!.summary).toContain("Price: $1,800.");
    }));

  it("says what the client said, not which topics came up", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client. 5-page website agreed at $1800.");
      const topics = "Marcus spoke with the client regarding website options, price and timing.";
      expect(await use(db, made, "log_reported_call", report(said, { clientSaid: topics }))).toMatchObject({ ok: false });
      expect(await use(db, made, "log_reported_call", report(said))).toMatchObject({ ok: true });
    }));
});

describe("what June knows of it", () => {
  const website = "The client agreed to a 5-page author website for $1,800.";

  it("is what a person confirmed, without the price, and who spoke with the client", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client. 5-page website agreed at $1800.");
      const talk = await say(db, made, "I think we should do the blurb first.");
      const remember = async (commentId: string, text: string, kind: "decision" | "risk" = "decision") => {
        const source = await resolveSource(db, made.client.id, { kind: "comment", id: commentId });
        if (!source.ok) throw new Error(source.error);
        const [fact] = await rememberFacts(
          db,
          made.client.id,
          [{ fact: { kind, bookId: made.project.id, text }, source: source.source }],
          { staffId: null, confirmed: false },
          new Date(),
        );
        if (!fact.ok) throw new Error(fact.error);
        return fact.id;
      };
      const agreed = await remember(said, website);
      const others = [
        await remember(said, "The client may leave if the website is late.", "risk"),
        await remember(said, "The client will be billed for the cost of the domain name."),
        await remember(talk, "We do the blurb first."),
      ];
      const forJune = async () => (await agreementsForJune(db, made.client.id, made.project.id)).agreed;

      // No call was logged from the comment yet, so it is the team talking among themselves.
      for (const id of [agreed, ...others]) await confirmFact(db, made.client.id, id, made.pm.id, new Date());
      expect(await forJune()).toEqual([]);

      expect(await use(db, made, "log_reported_call", report(said))).toMatchObject({ ok: true });
      expect(await forJune()).toEqual([
        { what: "The client agreed to a 5-page author website for the agreed price.", on: expect.any(String), with: "Marcus Test" },
      ]);
      expect(await openToJune(db, await listFacts(db, made.client.id))).toEqual([agreed]);
      const { context } = await buildAgentContext(db, made.project.id);
      expect(JSON.stringify(context)).not.toContain("1,800");
      expect(context.agreed).toHaveLength(1);
    }));

  it("waits until a person has confirmed it, and leaves out another book's", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client. 5-page website agreed at $1800.");
      await use(db, made, "log_reported_call", report(said));
      const source = await resolveSource(db, made.client.id, { kind: "comment", id: said });
      if (!source.ok) throw new Error(source.error);
      const [fact] = await rememberFacts(
        db,
        made.client.id,
        [{ fact: { kind: "decision", bookId: made.project.id, text: website }, source: source.source }],
        { staffId: null, confirmed: false },
        new Date(),
      );
      expect((await agreementsForJune(db, made.client.id, made.project.id)).agreed).toEqual([]);
      if (fact.ok) await confirmFact(db, made.client.id, fact.id, made.pm.id, new Date());
      expect((await agreementsForJune(db, made.client.id, made.project.id)).agreed).toHaveLength(1);
      expect((await agreementsForJune(db, made.client.id, made.card.id)).agreed).toEqual([]);
    }));

  it("includes what the client said they would send, until the agent sees it was done", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client. They will email an author photo and a short bio.");
      const photo = "The client will email an author photo and a short bio.";
      const logged = report(said, { price: null, clientWillDo: [photo] });
      expect(await use(db, made, "log_reported_call", logged)).toMatchObject({ ok: true });
      const [fact] = await listFacts(db, made.client.id);
      expect(fact).toMatchObject({ kind: "client_task", text: photo, confirmedBy: null, sources: [{ id: said }] });
      const toDo = async () => (await buildAgentContext(db, made.project.id)).context.clientToDo;
      expect(await toDo()).toEqual([]);

      await confirmFact(db, made.client.id, fact.id, made.pm.id, new Date());
      expect(await toDo()).toEqual([{ what: photo, on: expect.any(String), with: "Marcus Test" }]);

      // A correction that says the same in other words does not add it twice.
      const fix = await say(db, made, "Correction: they will send the author photo and the short bio by email next week.");
      const again = report(fix, {
        corrects: true,
        price: null,
        clientWillDo: ["The client will email the author photo and short bio next week."],
        earlierFacts: [{ factId: fact.id, stillTrue: true }],
      });
      expect(await use(db, made, "log_reported_call", again)).toMatchObject({ ok: true });
      expect(await listFacts(db, made.client.id)).toHaveLength(1);

      const done = await endFact(db, made.client.id, fact.id, { staffId: null, reason: "They emailed both" }, new Date());
      expect(done).toMatchObject({ ok: true });
      expect(await toDo()).toEqual([]);
    }));

  it("includes that the call took place, once when it was corrected", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const said = await say(db, made, "Called the client. 5-page website agreed at $1800.", minutesFromNow(-60));
      await use(db, made, "log_reported_call", report(said));
      const fix = await say(db, made, "Correction: it is 3 pages, not 5.", minutesFromNow(-30));
      expect(await use(db, made, "log_reported_call", report(fix, { corrects: true, price: null, agreed: ["A three-page website"] }))).toMatchObject({ ok: true });
      const ledger = await ledgerFor(db, { clientId: made.client.id, projectId: made.project.id, audience: "client_safe" });
      expect(ledger.touchpoints).toEqual([expect.objectContaining({ channel: "call", by: "team", about: "A call with Marcus Test" })]);
    }));
});

describe("the day's comments", () => {
  it("are not used up by what the client said, which is passed on once a card, and the PM hears of one held back", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      const mail = async (senderVerified: boolean) => {
        const [row] = await db
          .insert(emails)
          .values({
            state: "received",
            address: "author@example.invalid",
            subject: "Cover",
            body: "Please make the title larger",
            messageId: `<${Math.random()}@example.invalid>`,
            senderVerified,
            clientId: made.client.id,
            projectId: made.project.id,
            occurredAt: new Date(),
          })
          .returning();
        return [{ kind: "email", emailId: row.id }];
      };
      const comment = (message: string, sources: object[] = []) =>
        ({ cardId: made.card.id, message, sources, rationale: "For the team.", evidence: [] });
      const spend = (n: number) =>
        db.insert(aiActions).values(
          Array.from({ length: n }, () => ({
            projectId: made.project.id,
            kind: "card_changes" as const,
            mode: "auto" as const,
            decision: "executed" as const,
            summary: "Commented",
            payload: { type: "comment_card" },
          })),
        );

      await spend(MAX_AI_COMMENTS_PER_DAY - 1);
      const theirs = await mail(true);
      expect(await use(db, made, "comment_card", comment("The client asks for a larger title on the cover.", theirs))).toMatchObject({ ok: true });
      // That one did not count, so there is still one left.
      expect(await use(db, made, "comment_card", comment("The brief has arrived and is complete."))).toMatchObject({ ok: true });
      expect(await use(db, made, "comment_card", comment("Reminder: the dates need another look."))).toMatchObject({ ok: false });
      expect(await use(db, made, "comment_card", comment("Somebody should check the spelling of the blurb."))).toMatchObject({ ok: false });
      expect(await use(db, made, "comment_card", comment("The client also wants a darker sky painted.", await mail(true)))).toMatchObject({ ok: true });
      expect(await use(db, made, "comment_card", comment("Another thought about lettering styles entirely.", theirs))).toMatchObject({ ok: false });
      expect(await use(db, made, "comment_card", comment("Somebody unknown wants every colour changed.", await mail(false)))).toMatchObject({ ok: false });

      const told = await db.select().from(notifications).where(eq(notifications.recipientId, made.pm.id));
      const held = told.filter((n) => n.title.includes("held back"));
      expect(held).toHaveLength(1);
      expect(held[0]).toMatchObject({ body: "Reminder: the dates need another look.", entityId: made.card.id });
    }));
});

describe("the PM's answer", () => {
  it("is passed on once, also when the day's comments are used up", () =>
    rolledBack(async (db) => {
      const made = await setUp(db);
      await db.insert(aiActions).values(
        Array.from({ length: MAX_AI_COMMENTS_PER_DAY }, () => ({
          projectId: made.project.id,
          kind: "card_changes" as const,
          mode: "auto" as const,
          decision: "executed" as const,
          summary: "Commented",
          payload: { type: "comment_card" },
        })),
      );
      const [asked] = await db
        .insert(clientQuestions)
        .values({
          clientId: made.client.id,
          projectId: made.project.id,
          question: "May we buy the domain name?",
          outcome: "answered",
          answer: "Yes",
          closedById: made.pm.id,
          closedAt: new Date(),
        })
        .returning();
      const comment = (message: string, answerId?: string) =>
        ({ cardId: made.card.id, message, answerId, rationale: "The PM answered.", evidence: [] });
      expect(await use(db, made, "comment_card", comment("The brief arrived."))).toMatchObject({ ok: false, error: expect.stringContaining("create_card") });
      expect(await use(db, made, "comment_card", comment("Not an answer of theirs.", made.card.id))).toMatchObject({ ok: false });
      expect(await use(db, made, "comment_card", comment("Priya says yes: please buy the domain name and tell the client.", asked.id))).toMatchObject({ ok: true });
      expect(await use(db, made, "comment_card", comment("Reminder about something else entirely.", asked.id))).toMatchObject({ ok: false });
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
      // The card says what to make, and nothing about why it was suggested.
      expect(await find()).toMatchObject([{ assigneeId: ownerId, dueDate: website.dueDate, description: website.description }]);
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
