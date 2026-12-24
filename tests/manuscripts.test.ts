// The manuscript a client uploads on a form is put on the card where the work on it starts.
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { attachments, clientFiles, fileChecks, formResponses, tasks } from "../src/db/schema";
import { noticedFrom, plainEvidence } from "../src/lib/evidence";
import type { BriefType } from "../src/lib/intake";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import { checkFinishedWork } from "../src/server/ai/file-checks";
import { addAttachment, listAttachments, removeAttachment } from "../src/server/attachments";
import { listDriveFile } from "../src/server/files/registry";
import { placeManuscripts } from "../src/server/files/manuscripts";
import type { FormSource } from "../src/server/forms/google";
import { listProjectFiles } from "../src/server/project-files";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
type Db = Parameters<Parameters<typeof rolledBack>[0]>[0];
type Work = Parameters<typeof addClientWork>[3]["type"];

const text = (words: string) => new TextEncoder().encode(words);

async function setUp(db: Db, work: Work[] = ["editorial_review", "proofreading"]) {
  const made = await addManagedProject(db, "The Clockmaker's Garden");
  const cards: Record<string, string> = {};
  for (const type of work) cards[type] = (await addClientWork(db, made.pm, made.project.id, { type, dueDate: "2031-03-01" })).id;
  const drive = new Map<string, Uint8Array>();
  let fetched = 0;
  const forms = {
    download: async (id: string) => {
      fetched++;
      const bytes = drive.get(id);
      if (!bytes) throw new Error("Drive is down");
      return { bytes };
    },
  } as unknown as FormSource;
  const upload = async (form: BriefType, name: string, bytes: Uint8Array | null, receivedAt = new Date()) => {
    const [response] = await db
      .insert(formResponses)
      .values({ responseId: randomUUID(), form, submittedAt: receivedAt, answers: [], projectId: made.project.id })
      .returning();
    const driveFileId = randomUUID();
    if (bytes) drive.set(driveFileId, bytes);
    const file = await listDriveFile(db, {
      clientId: made.client.id,
      projectId: made.project.id,
      source: "form",
      sourceRef: response.id,
      name,
      contentType: "text/plain",
      driveFileId,
      receivedAt,
    });
    return { file: file!, comesBack: (b: Uint8Array) => drive.set(driveFileId, b) };
  };
  const place = (now = new Date()) => placeManuscripts(db, { env: {}, forms: () => forms }, now);
  const on = (type: string) => listAttachments(db, made.pm, cards[type]);
  return { ...made, cards, upload, place, on, fetched: () => fetched };
}

describe("a manuscript sent on a form", () => {
  it("goes on the editorial review card once, though it came on both forms", () =>
    rolledBack(async (db) => {
      const s = await setUp(db);
      await s.upload("editing_proofreading", "garden.txt", text("Chapter one"));
      await s.upload("formatting_publishing", "garden.txt", text("Chapter one"));
      await s.upload("cover_design", "sketch.txt", text("A garden"));
      await s.upload("formatting_publishing", "author.jpg", text("picture"));
      expect(await s.place()).toEqual({ placed: 1, failed: 0 });
      expect(await s.place()).toEqual({ placed: 0, failed: 0 });
      expect(s.fetched()).toBe(2);
      expect(await s.on("editorial_review")).toMatchObject([{ name: "garden.txt", uploadedBy: `${s.client.name} (client)` }]);
      expect(await s.on("proofreading")).toHaveLength(0);

      const files = await listProjectFiles(db, s.pm, s.project.id);
      expect(files.filter((f) => f.name === "garden.txt")).toMatchObject([{ kind: "attachment", source: "form" }]);

      // A changed manuscript is a new file, and one a person took off stays off.
      await s.upload("editing_proofreading", "garden-2.txt", text("Chapter one and two"));
      expect(await s.place()).toEqual({ placed: 1, failed: 0 });
      for (const file of await s.on("editorial_review")) await removeAttachment(db, s.pm, file.id);
      expect(await s.place()).toEqual({ placed: 0, failed: 0 });
      // What the client sent is still kept.
      expect((await db.select().from(clientFiles).where(eq(clientFiles.projectId, s.project.id))).filter((f) => f.storageName)).toHaveLength(3);
    }));

  it("goes to the first work there is, and nowhere once that is done or has begun", () =>
    rolledBack(async (db) => {
      const s = await setUp(db, ["proofreading"]);
      await s.upload("editing_proofreading", "garden.txt", text("Chapter one"));
      await s.place();
      expect(await s.on("proofreading")).toHaveLength(1);

      const done = await setUp(db);
      await db.update(tasks).set({ stage: "completed" }).where(eq(tasks.id, done.cards.editorial_review));
      await done.upload("editing_proofreading", "done.txt", text("Chapter one"));
      expect(await done.place()).toEqual({ placed: 0, failed: 0 });

      const begun = await setUp(db);
      await begun.upload("editing_proofreading", "begun.txt", text("Chapter one"), new Date(Date.now() - 86_400_000));
      await addAttachment(db, begun.pm, begun.cards.editorial_review, { name: "edited.txt", bytes: text("Chapter 1") });
      expect(await begun.place()).toEqual({ placed: 0, failed: 0 });
    }));

  it("is tried again later when it cannot be fetched", () =>
    rolledBack(async (db) => {
      const s = await setUp(db);
      const { comesBack } = await s.upload("editing_proofreading", "garden.txt", null);
      expect(await s.place()).toEqual({ placed: 0, failed: 1 });
      comesBack(text("Chapter one"));
      expect(await s.place()).toEqual({ placed: 0, failed: 0 });
      expect(await s.place(new Date(Date.now() + 11 * 60_000))).toEqual({ placed: 1, failed: 0 });
    }));

  it("is never checked as if it were finished work", () =>
    rolledBack(async (db) => {
      const s = await setUp(db);
      const admin = await addStaff(db, "admin");
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "card_changes", { mode: "auto" });
      await s.upload("editing_proofreading", "garden.txt", text("Chapter one"));
      await s.place();
      const card = s.cards.editorial_review;
      await db.update(tasks).set({ stage: "review" }).where(eq(tasks.id, card));
      const services = { env: { AI_ENABLED: "true", AI_AUTONOMY: "true" }, mailbox: () => null, forms: () => null, ai: () => null, keepAlive: () => {} };
      const later = new Date(Date.now() + 3_600_000);
      await checkFinishedWork(db, services, { now: later });
      const checked = () => db.select().from(fileChecks).where(eq(fileChecks.taskId, card));
      expect(await checked()).toHaveLength(0);

      const work = await addAttachment(db, s.pm, card, { name: "garden-edited.txt", bytes: text("Chapter one, edited") });
      await checkFinishedWork(db, services, { now: later });
      expect(await checked()).toMatchObject([{ attachmentId: work.id }]);
      expect((await db.select().from(attachments).where(eq(attachments.taskId, card)))).toHaveLength(2);
    }));
});

describe("where the AI noticed something", () => {
  it("is shown without our record ids", () => {
    const id = "60e5af9e-27a3-4eaa-8c63-d68b5dbe902d";
    expect(plainEvidence([`Client email ${id}: 'Yes, go ahead.'`, `Fact (${id}): Three pages`, id])).toEqual([
      "Client email: 'Yes, go ahead.'",
      "Fact: Three pages",
    ]);
    expect(noticedFrom([id])).toBe("Noticed from: the project record");
  });
});
