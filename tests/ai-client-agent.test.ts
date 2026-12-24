import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { aiHarnessRuns, aiRuns, clients, emails, handoffs, tasks } from "../src/db/schema";
import { setHandsOff, setMaster, setMode } from "../src/server/ai/autopilot";
import { addInstruction, getClientState } from "../src/server/ai/client-state";
import { listHarnessRuns, runClientAgent } from "../src/server/ai/harness";
import type { AiProvider, AiTurnRequest, AiTurnResponse } from "../src/server/ai/provider";
import { updateLead } from "../src/server/leads";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { createProject, updateProject } from "../src/server/projects";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
// Wednesday 14:00 UTC, inside business hours
const NOW = new Date("2026-11-04T14:00:00Z");
const CLIENT = "author@example.invalid";
const ENV = {
  AI_ENABLED: "true",
  AI_AUTONOMY: "true",
  BUSINESS_TIME_ZONE: "UTC",
  BUSINESS_HOURS: "09:00-18:00",
  CALL_HOURS: "09:00-18:00",
  EMAIL_ALLOWLIST: CLIENT,
};

type Call = { name: string; args: Record<string, unknown> };
const turn = (calls: Call[], text = ""): AiTurnResponse => ({
  text,
  toolCalls: calls.map((c, i) => ({ id: `${c.name}-${i}`, ...c })),
  inputTokens: 100,
  cachedInputTokens: 0,
  outputTokens: 10,
});
const done = turn([], "Done.");

/** A model that sorts mail as told, approves drafts, and follows a script of tool calls. */
function scripted(options: { intent?: string; upset?: boolean; agent?: (turn: number) => AiTurnResponse; body?: string }) {
  const agentReqs: AiTurnRequest[] = [];
  let agentTurn = 0;
  let commsTurn = 0;
  let sorted = 0;
  const provider: AiProvider = {
    async generate(request) {
      const sorting = request.system.startsWith("You sort one email");
      if (sorting) sorted++;
      const answer = sorting
        ? { intent: options.intent ?? "question_status", confidence: 0.95, upset: options.upset ?? false }
        : { safe_to_send: true, problems: [] };
      return { text: JSON.stringify(answer), inputTokens: 10, outputTokens: 5 };
    },
    async generateTurn(request) {
      if (request.tools?.some((t) => t.name === "submit_client_email")) {
        if (commsTurn++ % 2 === 1) return done;
        return turn([
          {
            name: "submit_client_email",
            args: {
              subject: "Re: Cover check",
              body: options.body ?? "Hello Ada,\n\nYour cover is with our design team.",
              rationale: "Status question",
            },
          },
        ]);
      }
      agentReqs.push(structuredClone(request));
      return options.agent?.(agentTurn++) ?? done;
    },
  };
  return { provider, agentReqs, sortedCount: () => sorted };
}

const prompt = (request: AiTurnRequest) => JSON.stringify(request.messages);

function outbox() {
  const sent: Outgoing[] = [];
  const mailbox: Mailbox = { address: "team@example.invalid", send: async (m) => void sent.push(m), fetchAfter: async () => [] };
  return { sent, mailbox: () => mailbox };
}

type Db = Parameters<Parameters<typeof rolledBack>[0]>[0];

/** A client with two books, the AI switched on, and nothing waiting. */
async function twoBooks(db: Db) {
  const admin = await addStaff(db, "admin");
  const { pm, project: first, client } = await addManagedProject(db, "The Night Ledger");
  await updateLead(db, pm, client.id, { email: CLIENT });
  await db.update(clients).set({ timeZone: "UTC" }).where(eq(clients.id, client.id));
  const made = await createProject(db, pm, { clientId: client.id, bookTitle: "The Salt Orchard" });
  const second = await updateProject(db, pm, made.id, { pmId: pm.id });
  await setMaster(db, admin, { enabled: true });
  await setMode(db, admin, "card_changes", { mode: "auto" });
  await setMode(db, admin, "email_reply", { mode: "auto" });
  return { admin, pm, client, first, second };
}

async function newMail(db: Db, clientId: string, extra: Partial<typeof emails.$inferInsert> = {}) {
  const [mail] = await db
    .insert(emails)
    .values({
      state: "received",
      address: CLIENT,
      subject: "Cover check",
      body: "Where does the cover for The Salt Orchard stand?",
      messageId: `<${Math.random().toString(36).slice(2)}@example.invalid>`,
      senderVerified: true,
      clientId,
      projectId: null,
      occurredAt: new Date(NOW.getTime() - 15 * 60_000),
      ...extra,
    })
    .returning();
  return mail;
}

const HANDED_OVER = "A client email needs a person";
const handedOver = async (db: Db, bookId: string) =>
  (await db.select().from(tasks).where(eq(tasks.projectId, bookId))).filter((c) => c.title === HANDED_OVER);
const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe("the client's project agent", () => {
  it("files an email that is on no book, answers it once, and keeps a plan", () =>
    rolledBack(async (db) => {
      const { client, second } = await twoBooks(db);
      const mail = await newMail(db, client.id);
      const { sent, mailbox } = outbox();
      const { provider, agentReqs, sortedCount } = scripted({
        agent: (n) =>
          [
            turn([{ name: "file_email", args: { emailId: mail.id, bookId: second.id, reason: "Names the book" } }]),
            turn([
              {
                name: "draft_client_email",
                args: { bookId: second.id, emailId: mail.id, intent: "reply", instruction: "Say where the cover is" },
              },
            ]),
            turn([
              {
                name: "save_plan",
                args: {
                  summary: "The client asked about the cover; answered.",
                  books: [{ bookId: second.id, line: "Cover in design" }],
                  steps: [{ id: null, bookId: second.id, what: "Send cover concepts", who: "team", due: "2026-11-09", done: false }],
                  waitingOn: [],
                  questions: [],
                },
              },
            ]),
          ][n] ?? done,
      });

      const run = await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV, mailbox });
      expect(run.status).toBe("done");
      expect(prompt(agentReqs[0])).toContain("The Night Ledger");
      expect(prompt(agentReqs[0])).toContain("The Salt Orchard");

      const [filed] = await db.select().from(emails).where(eq(emails.id, mail.id));
      expect(filed.projectId).toBe(second.id);
      expect(sortedCount()).toBe(1);
      expect(sent).toHaveLength(1);
      expect(await handedOver(db, second.id)).toHaveLength(0);

      const state = await getClientState(db, client.id);
      expect(state.summary).toContain("cover");
      expect(state.steps).toMatchObject([{ what: "Send cover concepts", bookId: second.id, done: false }]);
      expect(state.steps[0].id).toBeTruthy();

      // Nothing new: the model is not asked again, and nothing is sent again.
      const turns = agentReqs.length;
      const again = await runClientAgent(db, provider, CONFIG, client.id, {
        now: new Date(NOW.getTime() + 60_000),
        env: ENV,
        mailbox,
      });
      expect(again).toEqual({ status: "skipped", reason: "nothing_changed" });
      expect(agentReqs).toHaveLength(turns);
      expect(sent).toHaveLength(1);

      const runs = await listHarnessRuns(db, {});
      expect(runs.some((r) => r.agent === "client_agent")).toBe(true);
    }));

  it("leaves an upset client to a person and sends nothing", () =>
    rolledBack(async (db) => {
      const { client, first } = await twoBooks(db);
      const mail = await newMail(db, client.id, { projectId: first.id, body: "I am fed up. Where is my cover?" });
      const { sent, mailbox } = outbox();
      const { provider, agentReqs } = scripted({
        intent: "complaint",
        upset: true,
        agent: (n) =>
          n === 0
            ? turn([
                {
                  name: "draft_client_email",
                  args: { bookId: first.id, emailId: mail.id, intent: "reply", instruction: "Acknowledge" },
                },
              ])
            : done,
      });

      const run = await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV, mailbox });
      expect(run.status).toBe("done");
      expect(sent).toHaveLength(0);
      expect(prompt(agentReqs[0])).toContain('needsPerson\\": true');
      // What was agreed, and where each brief form stands, are always in front of it.
      for (const part of ["agreed", "briefForms"]) expect(prompt(agentReqs[0])).toContain(`${part}\\"`);
      const cards = await db.select().from(tasks).where(eq(tasks.projectId, first.id));
      expect(cards.some((c) => c.title.startsWith("Client email needs you"))).toBe(true);
    }));

  it("keeps an email with private details from the model", () =>
    rolledBack(async (db) => {
      const { client, first } = await twoBooks(db);
      await newMail(db, client.id, { projectId: first.id, body: "My password is hunter2-Xq9, use it." });
      const { provider, agentReqs, sortedCount } = scripted({});

      await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV });
      expect(prompt(agentReqs[0])).not.toContain("hunter2");
      expect(sortedCount()).toBe(0);
    }));

  it("refuses a book that is another client's", () =>
    rolledBack(async (db) => {
      const { client } = await twoBooks(db);
      const other = await addManagedProject(db, "Someone Else's Book");
      const mail = await newMail(db, client.id);
      const results: string[] = [];
      const { provider } = scripted({
        agent: (n) =>
          [
            turn([
              { name: "file_email", args: { emailId: mail.id, bookId: other.project.id, reason: "Guess" } },
              { name: "list_project_cards", args: { bookId: other.project.id } },
            ]),
          ][n] ?? done,
      });
      const spy: AiProvider = {
        ...provider,
        async generateTurn(request) {
          results.push(prompt(request));
          return provider.generateTurn!(request);
        },
      };

      await runClientAgent(db, spy, CONFIG, client.id, { now: NOW, env: ENV });
      const [kept] = await db.select().from(emails).where(eq(emails.id, mail.id));
      expect(kept.projectId).toBeNull();
      expect(results.at(-1)).toContain("not one of this client");
    }));

  it("gives out no work until the PM accepts the sales handoff", () =>
    rolledBack(async (db) => {
      const { admin, pm, client, first } = await twoBooks(db);
      await setMode(db, admin, "assignment", { mode: "auto" });
      const designer = await addStaff(db, "design_head");
      const cover = await addClientWork(db, pm, first.id, { type: "cover", dueDate: "2026-11-20" });
      const submitted = { projectId: first.id, status: "submitted" as const };
      await db.insert(handoffs).values(submitted).onConflictDoUpdate({ target: handoffs.projectId, set: submitted });
      const owner = async () => (await db.select().from(tasks).where(eq(tasks.id, cover.id)))[0].assigneeId;
      const assign = () =>
        scripted({
          agent: (n) =>
            n === 0
              ? turn([
                  {
                    name: "assign_card",
                    args: { bookId: first.id, cardId: cover.id, staffId: designer.id, rationale: "Has room", evidence: [] },
                  },
                ])
              : done,
        });

      const early = assign();
      await runClientAgent(db, early.provider, CONFIG, client.id, { now: NOW, env: ENV });
      expect(prompt(early.agentReqs[0])).not.toContain(`cardId\\": \\"${cover.id}`);
      expect(prompt(early.agentReqs[1])).toContain("has not accepted the sales handoff");
      expect(await owner()).toBe(pm.id);

      await db
        .update(handoffs)
        .set({ status: "confirmed", confirmedById: pm.id, confirmedAt: after(1), updatedAt: after(1) })
        .where(eq(handoffs.projectId, first.id));
      const later = assign();
      const run = await runClientAgent(db, later.provider, CONFIG, client.id, { now: after(2), env: ENV });
      expect(run.status).toBe("done");
      expect(prompt(later.agentReqs[0])).toContain(`cardId\\": \\"${cover.id}`);
      expect(await owner()).toBe(designer.id);
    }));

  it("is told that a suggestion waiting for a person has not happened", () =>
    rolledBack(async (db) => {
      const { admin, pm, client, first } = await twoBooks(db);
      await setMode(db, admin, "assignment", { mode: "suggest" });
      const designer = await addStaff(db, "design_head");
      const cover = await addClientWork(db, pm, first.id, { type: "cover", dueDate: "2026-11-20" });
      const { provider, agentReqs } = scripted({
        agent: (n) =>
          n === 0
            ? turn([
                {
                  name: "assign_card",
                  args: { bookId: first.id, cardId: cover.id, staffId: designer.id, rationale: "Has room", evidence: [] },
                },
              ])
            : done,
      });

      await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV });
      expect(prompt(agentReqs[1])).toContain("Not done. This is a suggestion");
      expect((await db.select().from(tasks).where(eq(tasks.id, cover.id)))[0].assigneeId).toBe(pm.id);

      const turns = agentReqs.length;
      await runClientAgent(db, provider, CONFIG, client.id, { now: after(5), env: ENV, force: true });
      const next = prompt(agentReqs[turns]);
      expect(next.split("WAITING FOR A PERSON (suggested, not done)")[1]).toContain(designer.name);
    }));

  it("leaves a client alone when every book is hands off", () =>
    rolledBack(async (db) => {
      const { admin, client, first, second } = await twoBooks(db);
      await setHandsOff(db, admin, first.id, { handsOff: true });
      await setHandsOff(db, admin, second.id, { handsOff: true });
      await newMail(db, client.id);
      const { provider } = scripted({});
      const run = await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV });
      expect(run).toEqual({ status: "skipped", reason: "hands_off" });
    }));

  it("checks once a day even when nothing happened, with the PM's instructions", () =>
    rolledBack(async (db) => {
      const { pm, client, first } = await twoBooks(db);
      await addClientWork(db, pm, first.id, { type: "cover", dueDate: "2026-12-20" });
      await addInstruction(db, client.id, pm.id, "Never chase this client on a Friday.", NOW);
      const { provider, agentReqs } = scripted({});

      const monday = new Date("2026-11-09T10:00:00Z");
      expect((await runClientAgent(db, provider, CONFIG, client.id, { now: monday, env: ENV })).status).toBe("done");
      expect(prompt(agentReqs[0])).toContain("Never chase this client on a Friday.");
      const later = await runClientAgent(db, provider, CONFIG, client.id, {
        now: new Date("2026-11-09T11:00:00Z"),
        env: ENV,
      });
      expect(later.status).toBe("skipped");
      const night = await runClientAgent(db, provider, CONFIG, client.id, {
        now: new Date("2026-11-10T02:00:00Z"),
        env: ENV,
      });
      expect(night.status).toBe("skipped");
      const tuesday = await runClientAgent(db, provider, CONFIG, client.id, {
        now: new Date("2026-11-10T10:00:00Z"),
        env: ENV,
      });
      expect(tuesday.status).toBe("done");
      const runs = await db.select().from(aiHarnessRuns).where(eq(aiHarnessRuns.clientId, client.id));
      expect(runs.filter((r) => r.agent === "client_agent")).toHaveLength(2);
    }));

  it("hands a question to a person when the reply fails the wording check", () =>
    rolledBack(async (db) => {
      const { client, first } = await twoBooks(db);
      const mail = await newMail(db, client.id, { projectId: first.id });
      const { sent, mailbox } = outbox();
      const { provider } = scripted({
        body: "Hello Ada,\n\nYour cover will definitely be ready tomorrow.",
        agent: (n) =>
          n === 0
            ? turn([
                { name: "draft_client_email", args: { bookId: first.id, emailId: mail.id, intent: "reply", instruction: "Say" } },
              ])
            : done,
      });

      await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV, mailbox });
      expect(sent).toHaveLength(0);
      const cards = await handedOver(db, first.id);
      expect(cards).toHaveLength(1);
      expect(cards[0].description).toContain("did not write a reply");
    }));

  it("hands a question to a person when the agent never answers it", () =>
    rolledBack(async (db) => {
      const { client, first } = await twoBooks(db);
      await newMail(db, client.id, { projectId: first.id });
      const { provider } = scripted({});

      await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV });
      expect(await handedOver(db, first.id)).toHaveLength(1);
    }));

  it("tries an unreadable email three times, then hands it over without stalling the client", () =>
    rolledBack(async (db) => {
      const { client, first, second } = await twoBooks(db);
      const mail = await newMail(db, client.id, { projectId: first.id, body: "Unreadable question" });
      await newMail(db, client.id, { projectId: second.id, body: "Readable question" });
      const { provider, agentReqs } = scripted({});
      let tries = 0;
      const broken: AiProvider = {
        ...provider,
        async generate(request) {
          if (request.system.startsWith("You sort one email") && request.input.includes("Unreadable")) {
            tries++;
            throw new Error("model is down");
          }
          return provider.generate(request);
        },
      };
      const run = (minutes: number) => runClientAgent(db, broken, CONFIG, client.id, { now: after(minutes), env: ENV });

      // The other email is dealt with in the same run.
      expect((await run(0)).status).toBe("done");
      expect(prompt(agentReqs[0])).toContain("Readable question");
      expect(prompt(agentReqs[0])).not.toContain("Unreadable question");
      await run(10);
      expect(tries).toBe(1);
      await run(61);
      expect(tries).toBe(2);
      expect(await handedOver(db, first.id)).toHaveLength(0);
      await run(122);
      expect(tries).toBe(3);
      const cards = await handedOver(db, first.id);
      expect(cards).toHaveLength(1);
      expect(cards[0].description).toContain("could not read it");

      await run(183);
      expect(tries).toBe(3);
      const seen = await db.select().from(aiRuns).where(eq(aiRuns.inputHash, mail.id));
      expect(seen.some((r) => r.job === "agent_mail")).toBe(true);
    }));

  it("hands mail to a person when the agent's runs keep failing", () =>
    rolledBack(async (db) => {
      const { client, first } = await twoBooks(db);
      await newMail(db, client.id, { projectId: first.id });
      const { provider } = scripted({});
      const failing: AiProvider = {
        ...provider,
        async generateTurn() {
          throw new Error("model is down");
        },
      };
      const run = (minutes: number) => runClientAgent(db, failing, CONFIG, client.id, { now: after(minutes), env: ENV });

      for (const minutes of [0, 61, 122]) expect((await run(minutes)).status).toBe("failed");
      expect(await handedOver(db, first.id)).toHaveLength(0);
      expect(await run(183)).toEqual({ status: "skipped", reason: "gave_up" });
      expect(await handedOver(db, first.id)).toHaveLength(1);
    }));
});
