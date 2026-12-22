// A client's history: every kind of record once, filtered, paged without gaps, and private.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { aiActions, comments, emails, leadNotes, tasks, timelineEntries } from "../src/db/schema";
import { getClientHistory, HISTORY_PAGE, lastWorkingDay, recentHistory } from "../src/server/client-history";
import { createProject } from "../src/server/projects";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
// A Wednesday.
const NOW = new Date("2026-11-04T14:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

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

const mail = (clientId: string, n: number, occurredAt: Date, projectId: string | null = null) => ({
  state: "received" as const,
  address: "author@example.invalid",
  subject: `Mail ${n}`,
  body: "Hello",
  messageId: `<history-${n}@example.invalid>`,
  clientId,
  projectId,
  occurredAt,
});

/** One of each thing the history reads, all on Tuesday or Wednesday. */
async function everything(db: Db) {
  const made = await addManagedProject(db, "The Night Ledger");
  const { client, project, pm } = made;
  const colleague = await addStaff(db, "am");
  await db.insert(emails).values(mail(client.id, 1, ago(1), project.id));
  await db.insert(timelineEntries).values([
    { projectId: project.id, occurredAt: ago(2), recordedAt: ago(2), recordedByType: "staff", recordedByStaffId: pm.id, kind: "call", summary: "Rang about the cover" },
    { projectId: project.id, occurredAt: ago(3), recordedAt: ago(3), recordedByType: "staff", recordedByStaffId: colleague.id, kind: "record_change", summary: "Due date moved" },
    // The agent's change shows as what the agent did, below, and not twice.
    { projectId: project.id, occurredAt: ago(4), recordedAt: ago(4), recordedByType: "ai", kind: "record_change", summary: "Card given to Ivy" },
  ]);
  await db.insert(leadNotes).values([
    { clientId: client.id, authorId: colleague.id, body: "Likes mornings", channel: "note", createdAt: ago(5) },
    { clientId: client.id, authorId: colleague.id, body: "Deleted", channel: "note", createdAt: ago(5), deletedAt: ago(4) },
  ]);
  const [task] = await db.insert(tasks).values({ projectId: project.id, title: "Proofreading", createdById: pm.id, assigneeId: colleague.id, priority: "medium", estimatedHours: 2 }).returning();
  await db.insert(comments).values({
    taskId: task.id,
    authorId: colleague.id,
    body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Starting Monday" }] }] },
    createdAt: ago(6),
  });
  await db.insert(aiActions).values([
    { projectId: project.id, kind: "assignment", mode: "auto", decision: "executed", summary: "Gave the card to Ivy", createdAt: ago(7), undo: { taskId: task.id } },
    { projectId: project.id, kind: "email_reply", mode: "suggest", decision: "queued", summary: "Drafted a reply", createdAt: ago(8) },
  ]);
  return { ...made, colleague, task };
}

describe("a client's history", () => {
  it("shows each kind of record once, newest first, and filters by kind and book", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await everything(db);
      const other = await createProject(db, pm, { clientId: client.id, bookTitle: "The Salt Orchard" });
      const since = ago(24).toISOString();
      const read = async (query: object) =>
        (await getClientHistory(db, pm, client.id, query)).items.filter((i) => i.at > since && i.at <= NOW.toISOString());

      const all = await read({});
      expect(all.map((i) => [i.kind, i.body ?? i.title])).toEqual([
        ["email", "Hello"],
        ["call", "Rang about the cover"],
        ["work", "Due date moved"],
        ["note", "Likes mornings"],
        ["work", "Starting Monday"],
        ["agent", "Gave the card to Ivy"],
        ["agent", "Drafted a reply"],
      ]);
      expect(all.find((i) => i.kind === "agent")?.action).toMatchObject({ undoable: true, undone: false });

      // An email the agent sent shows once, as the email, and still under what the agent did.
      const [sent] = await db
        .insert(emails)
        .values({ ...mail(client.id, 9, ago(0.5), project.id), state: "sent" as const })
        .returning();
      await db.insert(aiActions).values({
        projectId: project.id, kind: "email_reply", mode: "auto", decision: "executed", summary: "Sent Mail 9", payload: { emailId: sent.id }, createdAt: ago(0.5),
      });
      const about9 = (items: { title: string }[]) => items.filter((i) => i.title.includes("Mail 9"));
      expect(about9(await read({}))).toMatchObject([{ kind: "email", by: "AI assistant" }]);
      expect(about9(await read({ kind: "agent" }))).toHaveLength(1);

      expect((await read({ kind: "call" })).map((i) => i.body)).toEqual(["Rang about the cover"]);
      expect((await read({ kind: "work" })).map((i) => i.title)).toEqual(["Due date moved", "Comment on “Proofreading”"]);
      // A note on the client is about no one book.
      expect((await read({ book: project.id })).map((i) => i.kind)).not.toContain("note");
      expect(await read({ book: other.id })).toEqual([]);
    }));

  it("goes back page by page without missing or repeating, even within one moment", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const total = HISTORY_PAGE * 2 + 5;
      // Three at a time in the same moment, so one group falls across the end of a page.
      await db.insert(emails).values(Array.from({ length: total }, (_, n) => mail(client.id, n, ago(1 + Math.floor((n + 1) / 3)))));
      const seen: string[] = [];
      let before: string | null = null;
      do {
        const page = await getClientHistory(db, pm, client.id, { kind: "email", ...(before ? { before } : {}) });
        seen.push(...page.items.map((i) => i.id));
        before = page.next;
      } while (before);
      expect(seen).toHaveLength(total);
      expect(new Set(seen).size).toBe(total);
    }));

  it("refuses staff who may not read the client, and another client's book", () =>
    rolledBack(async (db) => {
      const { client, pm } = await addManagedProject(db);
      const elsewhere = await addManagedProject(db, "Another book");
      await expect(getClientHistory(db, await addStaff(db, "production_member"), client.id, {})).rejects.toThrow("access");
      await expect(getClientHistory(db, pm, client.id, { book: elsewhere.project.id })).rejects.toThrow("not this client");
      await expect(getClientHistory(db, pm, client.id, { kind: "secrets" })).rejects.toThrow();
    }));
});

describe("what a chat opens with", () => {
  it("leaves out the reader's own doings, what only waits, and anything older", () =>
    rolledBack(async (db) => {
      const { client, pm, project } = await everything(db);
      await db.insert(emails).values(mail(client.id, 2, ago(72), project.id));
      const recent = await recentHistory(db, { clientId: client.id, bookIds: [project.id], staffId: pm.id, now: NOW });
      expect(recent.since).toBe("yesterday");
      // Not the reader’s own call, the draft that waits, or last week’s email. The fifth is counted.
      expect(recent.items.map((i) => i.body ?? i.title)).toEqual(["Hello", "Due date moved", "Likes mornings", "Starting Monday"]);
      expect(recent.more).toBe(1);
    }));

  it("looks back to Friday on a Monday and over a weekend", () => {
    const friday = "2026-11-06T00:00:00.000Z";
    for (const day of ["2026-11-07", "2026-11-08", "2026-11-09"]) {
      expect(lastWorkingDay(new Date(`${day}T09:00:00Z`), "UTC").toISOString()).toBe(friday);
    }
    expect(lastWorkingDay(NOW, "UTC").toISOString()).toBe("2026-11-03T00:00:00.000Z");
  });
});
