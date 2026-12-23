// Small pictures of attached files, and what the agent is told of work on its way to the client.
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { addClientWork } from "../scripts/client-work";
import { attachments, scheduledCalls } from "../src/db/schema";
import { buildCompactSnapshot } from "../src/server/ai/harness/snapshot";
import { recentCalls } from "../src/server/ai/harness/triggers";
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
      expect(await card()).not.toHaveProperty("note");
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
