// The Today page: each of a person's clients and what waits for them, and one chat over them all.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { clientAgentState, clientQuestions, comments, emails, projects } from "../src/db/schema";
import { plainText } from "../src/lib/comment-doc";
import { waitingWords } from "../src/lib/today";
import { addSystemProposal } from "../src/server/agent/proposals";
import { askAuditThread, createAuditThread } from "../src/server/ai/harness";
import { getAuditThreadMessages, listAuditThreads } from "../src/server/ai/harness/client-audit";
import type { AiProvider, AiTurnRequest } from "../src/server/ai/provider";
import { raiseConcern } from "../src/server/health";
import { updateProject } from "../src/server/projects";
import { getToday } from "../src/server/today";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", BUSINESS_HOURS: "09:00-18:00" };
const NOW = new Date("2026-11-04T14:00:00Z");

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

type Db = Parameters<Parameters<typeof rolledBack>[0]>[0];
type Call = { name: string; args: Record<string, unknown> };

/** A model that makes one round of these calls, then answers. */
function calls(...toCall: Call[]) {
  const asked: AiTurnRequest[] = [];
  const provider: AiProvider = {
    generate: async () => ({ text: "{}", inputTokens: 1, outputTokens: 1 }),
    async generateTurn(request) {
      asked.push(structuredClone(request));
      const first = asked.length === 1;
      return {
        text: first ? "" : "Done.",
        toolCalls: first ? toCall.map((c, i) => ({ id: `${c.name}-${i}`, ...c })) : [],
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
      };
    },
  };
  return { provider, asked, seen: () => asked.map((r) => JSON.stringify(r.messages)).join("\n") };
}

const step = (id: string, who: "pm" | "agent", due: string | null, done = false) => ({
  id, what: `Step ${id}`, bookId: null, who, due, done, by: "agent" as const, at: NOW.toISOString(),
});

/** Two clients of one PM, and one of somebody else's. */
async function setUp(db: Db) {
  const mine = await addManagedProject(db, "The Night Ledger");
  const second = await addManagedProject(db, "The Salt Orchard");
  await updateProject(db, second.pm, second.project.id, { pmId: mine.pm.id });
  const theirs = await addManagedProject(db, "Someone Else's Book");
  return { pm: mine.pm, mine, second, theirs };
}

describe("today", () => {
  it("shows what waits for the person by client, the most urgent first, and only their own", () =>
    rolledBack(async (db) => {
      const { pm, mine, second, theirs } = await setUp(db);
      expect(await getToday(db, pm, NOW)).toEqual({ clients: [], quiet: 2 });

      await db.insert(clientQuestions).values({ clientId: mine.client.id, question: "Matte or gloss?" });
      await db.insert(emails).values({
        state: "received", address: "author@example.invalid", subject: "Cover", body: "Hello",
        messageId: "<today@example.invalid>", clientId: mine.client.id, occurredAt: NOW,
      });
      await addSystemProposal(db, mine.project.id, { kind: "email_draft", to: "a@example.com", subject: "Hello", text: "Hi.", reason: "" }, NOW);
      await db.insert(clientAgentState).values({
        clientId: second.client.id,
        steps: [step("a", "pm", "2026-11-04"), step("b", "pm", "2026-11-02"), step("c", "pm", "2026-11-09"), step("d", "agent", "2026-11-02"), step("e", "pm", "2026-11-02", true)],
      });
      await raiseConcern(db, theirs.pm, theirs.project.id, { summary: "Not theirs to see", severity: "major" });

      const { clients, quiet } = await getToday(db, pm, NOW);
      expect(quiet).toBe(0);
      expect(clients.map((c) => c.id)).toEqual([second.client.id, mine.client.id]);
      expect(clients[0].steps).toMatchObject([{ id: "b", overdue: true }, { id: "a", overdue: false }]);
      expect(waitingWords(clients[1].waiting)).toBe("1 question, 1 email to approve, 1 email on no book");
      expect(JSON.stringify(clients)).not.toContain("Not theirs to see");

      await raiseConcern(db, pm, mine.project.id, { summary: "Unhappy about the dates", severity: "major" });
      const later = await getToday(db, pm, NOW);
      expect(later.clients[0]).toMatchObject({ id: mine.client.id, concerns: [{ summary: "Unhappy about the dates" }] });
    }));

  it("leaves out a client whose books are all closed", () =>
    rolledBack(async (db) => {
      const { pm, second } = await setUp(db);
      await db.update(projects).set({ state: "completed" }).where(eq(projects.id, second.project.id));
      expect((await getToday(db, pm, NOW)).quiet).toBe(1);
    }));
});

describe("the chat about all of a person's clients", () => {
  const talk = async (db: Db, who: Parameters<typeof createAuditThread>[1], ...toCall: Call[]) => {
    const thread = await createAuditThread(db, who, {});
    const model = calls(...toCall);
    const answer = await askAuditThread(db, model.provider, who, thread.id, { message: "Do it" }, { env: ENV, now: NOW });
    return { ...model, thread, answer };
  };

  it("acts on a card of the client it names, and never on somebody else's client", () =>
    rolledBack(async (db) => {
      const { pm, mine, second, theirs } = await setUp(db);
      const card = await addClientWork(db, pm, second.project.id, { type: "cover" });
      const other = await addClientWork(db, theirs.pm, theirs.project.id, { type: "cover" });
      const { seen, answer } = await talk(
        db,
        pm,
        { name: "comment_card", args: { clientId: second.client.id, cardId: card.id, message: "Please check the spine." } },
        // The right card, under the wrong client.
        { name: "comment_card", args: { clientId: mine.client.id, cardId: card.id, message: "Wrong client." } },
        { name: "comment_card", args: { clientId: theirs.client.id, cardId: other.id, message: "Not mine." } },
        { name: "get_client", args: { clientId: theirs.client.id } },
        { name: "get_client", args: { clientId: mine.client.id } },
      );
      const said = (await db.select().from(comments)).map((c) => plainText(c.body));
      expect(said).toEqual(["Please check the spine."]);
      expect(seen()).toContain("does not have access to this client");
      expect(seen()).toContain("The Night Ledger");
      expect(seen()).not.toContain("Someone Else's Book");
      expect(answer.assistantMessage.toolSummary.filter((t) => t.ok).map((t) => t.clientId)).toEqual([second.client.id, mine.client.id]);
    }));

  it("has no way to write to or call a client", () =>
    rolledBack(async (db) => {
      const { pm } = await setUp(db);
      const { asked } = await talk(db, pm);
      const names = (asked[0].tools ?? []).map((t) => t.name);
      expect(names).toContain("get_client");
      expect(names).not.toContain("propose_email");
      expect(names).not.toContain("propose_call");
    }));

  it("is its owner's alone", () =>
    rolledBack(async (db) => {
      const { pm, mine, theirs } = await setUp(db);
      const { thread } = await talk(db, pm);
      expect((await listAuditThreads(db, pm, null)).map((t) => t.id)).toEqual([thread.id]);
      expect(await listAuditThreads(db, pm, mine.client.id)).toEqual([]);
      expect(await listAuditThreads(db, theirs.pm, null)).toEqual([]);
      const admin = await addStaff(db, "admin");
      await expect(getAuditThreadMessages(db, admin, thread.id)).rejects.toMatchObject({ status: 404 });
      await expect(createAuditThread(db, await addStaff(db, "employee"), {})).rejects.toMatchObject({ status: 403 });
    }));
});
