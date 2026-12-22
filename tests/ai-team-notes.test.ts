// What people write and decide reaches the client's project agent, once, and a note a person
// deleted reaches no AI at all.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  agentProposals,
  comments,
  handoffs,
  leadNotes,
  tasks,
  timelineEntries,
} from "../src/db/schema";
import { textComment } from "../src/lib/comment-doc";
import { ensureActor } from "../src/server/access";
import { getClientAuditDossier } from "../src/server/analytics/client-audit";
import { runClientAgent } from "../src/server/ai/harness";
import { clientReadTools } from "../src/server/ai/harness/client-read-tools";
import type { AiProvider, AiTurnRequest } from "../src/server/ai/provider";
import { verifyAuditCitations } from "../src/server/comment-sources";
import { addManagedProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };
// Wednesday 14:00 UTC
const NOW = new Date("2026-11-04T14:00:00Z");
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", BUSINESS_HOURS: "09:00-18:00" };
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

type Db = Parameters<Parameters<typeof rolledBack>[0]>[0];
type HasId = { id: string };

/** A client whose agent has already looked once, so only what comes after is new. */
async function lookedAfter(db: Db) {
  const { pm, project, client } = await addManagedProject(db, "The Night Ledger");
  const asked: AiTurnRequest[] = [];
  const provider: AiProvider = {
    generate: async () => ({ text: "{}", inputTokens: 1, outputTokens: 1 }),
    async generateTurn(request) {
      asked.push(structuredClone(request));
      return { text: "Done.", toolCalls: [], inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 };
    },
  };
  const run = (minutes: number) => runClientAgent(db, provider, CONFIG, client.id, { now: at(minutes), env: ENV });
  await runClientAgent(db, provider, CONFIG, client.id, { now: NOW, env: ENV, force: true });
  asked.length = 0;
  return { pm, project, client, run, seen: () => asked.map((r) => JSON.stringify(r.messages)).join("\n"), asked };
}

async function addCard(db: Db, project: HasId, pm: HasId) {
  const [card] = await db
    .insert(tasks)
    .values({
      projectId: project.id,
      title: "Cover concepts",
      assigneeId: pm.id,
      createdById: pm.id,
      stage: "in_progress",
      priority: "medium",
      estimatedHours: 1,
      position: "a0",
      createdAt: at(-600),
      updatedAt: at(-600),
    })
    .returning();
  return card;
}

const NOTHING = { status: "skipped", reason: "nothing_changed" };

describe("what people write reaches the project agent", () => {
  it("wakes at once for a logged call and a client note, reads the correction only, and once", () =>
    rolledBack(async (db) => {
      const { pm, project, client, run, seen } = await lookedAfter(db);
      expect(await run(1)).toEqual(NOTHING);

      const logged = {
        projectId: project.id,
        recordedByType: "staff" as const,
        recordedByStaffId: pm.id,
        kind: "call" as const,
        occurredAt: at(-300),
      };
      const [wrong] = await db
        .insert(timelineEntries)
        .values({ ...logged, summary: "He wants two covers.", recordedAt: at(2) })
        .returning();
      await db.insert(timelineEntries).values([
        { ...logged, summary: "He wants three covers. His password is hunter2.", recordedAt: at(3), correctsEntryId: wrong.id },
        { ...logged, kind: "record_change" as const, summary: "Changed the stage", recordedAt: at(3) },
      ]);
      await db.insert(leadNotes).values([
        { clientId: client.id, authorId: pm.id, channel: "whatsapp", body: "Prefers mornings", createdAt: at(3) },
        { clientId: client.id, authorId: pm.id, body: "Written by mistake", createdAt: at(3), deletedAt: at(3) },
      ]);

      expect((await run(4)).status).toBe("done");
      expect(seen()).toContain("He wants three covers.");
      expect(seen()).toContain("Prefers mornings");
      for (const kept of ["two covers", "hunter2", "Changed the stage", "Written by mistake"]) {
        expect(seen()).not.toContain(kept);
      }
      expect(await run(5)).toEqual(NOTHING);
    }));

  it("lets comments, decisions and handoff edits settle, then reads them together", () =>
    rolledBack(async (db) => {
      const { pm, project, run, seen, asked } = await lookedAfter(db);
      const card = await addCard(db, project, pm);
      await db.insert(comments).values([
        { taskId: card.id, authorId: pm.id, body: textComment([{ type: "text", text: "The designer is away until Monday" }]), createdAt: at(2) },
        { taskId: card.id, authorType: "ai", body: textComment([{ type: "text", text: "Said by the AI itself" }]), createdAt: at(2) },
      ]);
      await db.insert(agentProposals).values({
        source: "system",
        projectId: project.id,
        payload: { kind: "scope_flag", title: "Third cover concept", detail: "Not in the plan", evidence: [], category: "scope" } as never,
        status: "rejected",
        decidedById: pm.id,
        decidedAt: at(8),
      });
      await db
        .insert(handoffs)
        .values({ projectId: project.id, status: "submitted", updatedAt: at(9) })
        .onConflictDoUpdate({ target: handoffs.projectId, set: { status: "submitted", updatedAt: at(9) } });

      expect(await run(9)).toEqual(NOTHING);
      expect((await run(13)).status).toBe("done");
      expect(asked).toHaveLength(1);
      expect(seen()).toContain("The designer is away until Monday");
      expect(seen()).toContain("Third cover concept");
      expect(seen()).toContain("rejected");
      expect(seen()).toContain("handoffChange");
      expect(seen()).not.toContain("Said by the AI itself");
      expect(await run(40)).toEqual(NOTHING);
    }));

  it("takes a fresh comment along when something else wakes it, and does not run again for it", () =>
    rolledBack(async (db) => {
      const { pm, project, client, run, seen } = await lookedAfter(db);
      const card = await addCard(db, project, pm);
      await db.insert(comments).values({
        taskId: card.id,
        authorId: pm.id,
        body: textComment([{ type: "text", text: "Waiting on the spine width" }]),
        createdAt: at(3),
      });
      await db.insert(leadNotes).values({ clientId: client.id, authorId: pm.id, body: "Rang to say thanks", createdAt: at(3) });

      expect((await run(4)).status).toBe("done");
      expect(seen()).toContain("Waiting on the spine width");
      expect(await run(30)).toEqual(NOTHING);
    }));
});

describe("a deleted client note", () => {
  it("is kept from the chat, the audit and its sources", () =>
    rolledBack(async (db) => {
      const { pm, project, client } = await addManagedProject(db, "The Night Ledger");
      const [kept, gone] = await db
        .insert(leadNotes)
        .values([
          { clientId: client.id, authorId: pm.id, body: "Likes short emails" },
          { clientId: client.id, authorId: pm.id, body: "Written by mistake", deletedAt: new Date() },
        ])
        .returning();
      await db.insert(timelineEntries).values({
        projectId: project.id,
        recordedByType: "staff",
        recordedByStaffId: pm.id,
        kind: "call",
        summary: "Agreed a June launch",
        occurredAt: NOW,
      });
      const actor = await ensureActor(db, pm);

      const tool = clientReadTools({ actor, clientId: client.id, projectId: null, onCitations: () => {} }).find(
        (t) => t.name === "get_lead_history",
      )!;
      const read = await tool.execute(
        { db, runId: "t", agent: "t", projectId: null, stepIndex: 0, now: NOW, env: ENV },
        {} as never,
      );
      expect(JSON.stringify(read)).toContain("Likes short emails");
      expect(JSON.stringify(read)).toContain("Agreed a June launch");
      expect(JSON.stringify(read)).not.toContain("Written by mistake");

      const dossier = await getClientAuditDossier(db, actor, client.id);
      expect(dossier.leadNotes.map((n) => n.id)).toEqual([kept.id]);

      const cited = await verifyAuditCitations(db, { clientId: client.id }, [
        { kind: "lead_note", noteId: kept.id },
        { kind: "lead_note", noteId: gone.id },
      ]);
      expect(cited).toHaveLength(1);
      expect(await db.select().from(leadNotes).where(eq(leadNotes.clientId, client.id))).toHaveLength(2);
    }));
});
