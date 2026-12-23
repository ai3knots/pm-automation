// Small pictures of attached files, and what the agent is told of work on its way to the client.
import sharp from "sharp";
import { eq, inArray } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { addClientWork } from "../scripts/client-work";
import { attachments, scheduledCalls } from "../src/db/schema";
import { removeStoredFile } from "../src/server/attachment-store";
import { buildCompactSnapshot } from "../src/server/ai/harness/snapshot";
import { recentCalls } from "../src/server/ai/harness/triggers";
import { addAttachment, listAttachments } from "../src/server/attachments";
import { previewResponse } from "../src/server/preview";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("previewResponse", () => {
  const cover = () =>
    sharp({ create: { width: 1600, height: 2400, channels: 3, background: "#123456" } }).jpeg().toBuffer();

  it("makes a small picture, and a larger one when asked", async () => {
    const bytes = await cover();
    for (const [size, height] of [["small", 160], ["large", 1400]] as const) {
      const response = await previewResponse({ name: "cover.jpeg", bytes }, size);
      expect(response.headers.get("content-type")).toBe("image/webp");
      expect((await sharp(await response.arrayBuffer()).metadata()).height).toBe(height);
    }
  });

  it("refuses what is not a picture, whatever its name says", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    for (const file of [
      { name: "book.docx", bytes: await cover() },
      { name: "cover.png", bytes: svg },
      { name: "cover.png", bytes: Buffer.from("hello") },
    ]) {
      await expect(previewResponse(file, "small")).rejects.toMatchObject({ status: 404 });
    }
  });
});

describe("What the agent is told", () => {
  it("says work that passed our check has not gone to the client, and how many files have", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2031-03-01" });
      await db.insert(attachments).values(
        [null, new Date()].map((sentToClientAt, i) => ({
          taskId: cover.id,
          uploadedById: pm.id,
          name: `${i}.png`,
          contentType: "image/png",
          sizeBytes: 1,
          storageName: `preview-test-${i}`,
          sentToClientAt,
          sentToClientById: sentToClientAt ? pm.id : null,
        })),
      );
      await updateTask(db, pm, cover.id, { stage: "ready" });
      const card = async () =>
        (await buildCompactSnapshot(db, project.id))!.snapshot.openCards.find((c) => c.id === cover.id);
      expect(await card()).toMatchObject({
        files: { onCard: 2, sentToClient: 1 },
        note: expect.stringContaining("not with the client yet"),
      });
      await updateTask(db, pm, cover.id, { stage: "waiting" });
      const { note } = (await card())!;
      expect(note).toContain("the next move is theirs");
      expect(note).toContain("Last file sent to them: 1.png");
    }));

  it("says when the newest file repeats an earlier one, and stops once a new one is added", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await addClientWork(db, pm, project.id, { type: "cover", dueDate: "2031-03-01" });
      const other = await addClientWork(db, pm, project.id, { type: "formatting", dueDate: "2031-03-01" });
      const at = new Date("2026-12-23T10:00:00Z").getTime();
      let count = 0;
      const add = async (cardId: string, name: string, bytes: number[]) => {
        const { id } = await addAttachment(db, pm, cardId, { name, bytes: new Uint8Array(bytes) });
        // One transaction has one time, so each is given its own.
        await db.update(attachments).set({ createdAt: new Date(at + count++ * 60_000) }).where(eq(attachments.id, id));
        return id;
      };
      const newest = async () => {
        const built = await buildCompactSnapshot(db, project.id);
        return built!.snapshot.openCards.find((c) => c.id === cover.id)!.files!.newest;
      };
      const stored = async () =>
        (await db.select().from(attachments).where(inArray(attachments.taskId, [cover.id, other.id]))).map((f) => f.storageName);
      try {
        await add(cover.id, "a.png", [1, 2, 3]);
        await add(cover.id, "same size.png", [3, 2, 1]);
        await add(other.id, "a.png", [3, 2, 1]);
        expect(await newest()).not.toHaveProperty("repeat");

        await add(cover.id, "a v2.png", [1, 2, 3]);
        expect((await listAttachments(db, pm, cover.id)).map((f) => f.sameAs)).toEqual([
          null,
          null,
          { name: "a.png", at: new Date(at).toISOString() },
        ]);
        expect((await listAttachments(db, pm, other.id))[0].sameAs).toBeNull();
        expect(await newest()).toMatchObject({ name: "a v2.png", addedBy: pm.name, repeat: expect.stringContaining("same file") });

        await add(cover.id, "a v3.png", [1, 2, 4]);
        expect(await newest()).not.toHaveProperty("repeat");
      } finally {
        for (const name of await stored()) await removeStoredFile(name);
      }
    }));

  it("lists a cancelled call as cancelled", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const now = new Date();
      await db.insert(scheduledCalls).values({
        projectId: project.id,
        flow: "brief_gathering",
        state: "cancelled",
        reason: "Cancelled by Pat",
        earliestAt: now,
        latestAt: new Date(now.getTime() + 60_000),
      });
      expect(await recentCalls(db, [project.id], now)).toEqual([
        { bookId: project.id, call: "brief_gathering", state: "cancelled", reason: "Cancelled by Pat" },
      ]);
    }));
});
