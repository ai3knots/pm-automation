import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { aiHarnessRuns, clients, emails, tasks } from "../src/db/schema";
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
});
