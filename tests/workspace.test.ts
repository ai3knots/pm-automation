import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { aiHandsOff, emails } from "../src/db/schema";
import { setHandsOff } from "../src/server/ai/autopilot";
import { createProject, updateProject } from "../src/server/projects";
import { changeWorkspace, getWorkspace } from "../src/server/workspace";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("the project workspace", () => {
  it("shows the client's books and unfiled email, and lets the PM file it", () =>
    rolledBack(async (db) => {
      const { pm, project, client } = await addManagedProject(db, "The Night Ledger");
      const made = await createProject(db, pm, { clientId: client.id, bookTitle: "The Salt Orchard" });
      const second = await updateProject(db, pm, made.id, { pmId: pm.id });
      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "author@example.invalid",
          subject: "Cover check",
          body: "Hello",
          messageId: "<ws@example.invalid>",
          clientId: client.id,
          occurredAt: new Date(),
        })
        .returning();

      const before = await getWorkspace(db, pm, client.id);
      expect(before.books.map((b) => b.id)).toEqual([project.id, second.id]);
      expect(before.canManage).toBe(true);
      expect(before.unfiled).toMatchObject([{ id: mail.id }]);
      expect(before.recent.items).toMatchObject([{ kind: "email", bookId: null }]);

      await changeWorkspace(db, pm, client.id, { action: "file_email", emailId: mail.id, bookId: second.id });
      const after = await getWorkspace(db, pm, client.id);
      expect(after.unfiled).toEqual([]);
      expect(after.recent.items.find((i) => i.id === mail.id)?.bookId).toBe(second.id);
    }));

  it("switches the agent for every book, and leaves an admin's off to an admin", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { pm, project, client } = await addManagedProject(db);

      await changeWorkspace(db, pm, client.id, { action: "agent", on: false });
      expect((await getWorkspace(db, pm, client.id)).agent.on).toBe(false);
      await changeWorkspace(db, pm, client.id, { action: "agent", on: true });
      expect((await getWorkspace(db, pm, client.id)).agent.on).toBe(true);

      await setHandsOff(db, admin, project.id, { handsOff: true });
      await expect(changeWorkspace(db, pm, client.id, { action: "agent", on: true })).rejects.toThrow(/admin/);
      await changeWorkspace(db, admin, client.id, { action: "agent", on: true });
      expect(await db.select().from(aiHandsOff).where(eq(aiHandsOff.projectId, project.id))).toHaveLength(0);
    }));

  it("lets only the client's own PM, AM or an admin steer it", () =>
    rolledBack(async (db) => {
      const { client } = await addManagedProject(db);
      const other = await addStaff(db, "pm");
      await expect(changeWorkspace(db, other, client.id, { action: "agent", on: false })).rejects.toThrow();
    }));
});
