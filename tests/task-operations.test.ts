import { vi } from "vitest";
vi.mock("server-only", () => ({}));

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import { attachments, clientFiles, projectMembers, taskMembers, tasks, timelineEntries } from "../src/db/schema";
import { CommentDocError, plainText, readDescriptionDoc } from "../src/lib/comment-doc";
import { generateKeyBetween, generateNKeysBetween } from "../src/lib/fractional-index";
import { buildAgentContext } from "../src/server/agent/context";
import { buildProjectContext, contextHash } from "../src/server/ai/context";
import { buildCompactSnapshot } from "../src/server/ai/harness/pilot";
import { gateCard } from "../src/server/ai/policy";
import { getWorkloadStrip, listClientTasks } from "../src/server/boards";
import { getCardPage } from "../src/server/card-views";
import {
  addChecklistItem,
  deleteChecklistItem,
  listChecklists,
  MAX_CHECKLIST_ITEMS,
  updateChecklistItem,
} from "../src/server/checklists";
import { listClientWork } from "../src/server/client-tasks";
import { listProjectFiles } from "../src/server/project-files";
import {
  addProjectMembers,
  listProjectMembers,
  removeProjectMember,
} from "../src/server/project-members";
import {
  archiveTask,
  bulkUpdateTasks,
  createTask,
  listProjectTasks,
  reorderTask,
  updateTask,
} from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("fractional-index", () => {
  it("generates lexicographically ordered keys between any bounds", () => {
    const k1 = generateKeyBetween(null, null);
    const k0 = generateKeyBetween(null, k1);
    const k2 = generateKeyBetween(k1, null);
    const kMid = generateKeyBetween(k0, k1);
    expect(k0 < kMid).toBe(true);
    expect(kMid < k1).toBe(true);
    expect(k1 < k2).toBe(true);

    // Tight adjacent bounds
    const tight = generateKeyBetween("A", "B");
    expect("A" < tight && tight < "B").toBe(true);

    // Batch generation
    const batch = generateNKeysBetween("A", "Z", 5);
    expect(batch).toHaveLength(5);
    for (let i = 1; i < batch.length; i++) {
      expect(batch[i - 1] < batch[i]).toBe(true);
    }
    expect("A" < batch[0] && batch[4] < "Z").toBe(true);
  });
});

describe("readDescriptionDoc", () => {
  it("rejects mention nodes and extracts plainText", () => {
    expect(() =>
      readDescriptionDoc({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Ping " },
              { type: "mention", attrs: { id: "00000000-0000-0000-0000-000000000001", label: "Ivy" } },
            ],
          },
        ],
      }),
    ).toThrow(CommentDocError);

    const doc = readDescriptionDoc({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Clean spec" }] }],
    });
    expect(plainText(doc)).toBe("Clean spec");
  });
});

describe("task operations (Phase 3)", () => {
  it("reorders cards with fractional position without polluting timeline_entries", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const a = await createTask(db, pm, project.id, {
        title: "Card A",
        estimatedHours: 1,
        priority: "medium",
      });
      const b = await createTask(db, pm, project.id, {
        title: "Card B",
        estimatedHours: 1,
        priority: "medium",
      });

      const beforeTimeline = await db
        .select()
        .from(timelineEntries)
        .where(eq(timelineEntries.projectId, project.id));

      const beforePos = generateKeyBetween(null, a.position);
      const reordered = await reorderTask(db, pm, b.id, { position: beforePos });
      expect(reordered.position).toBe(beforePos);

      const afterTimeline = await db
        .select()
        .from(timelineEntries)
        .where(eq(timelineEntries.projectId, project.id));
      expect(afterTimeline.length).toBe(beforeTimeline.length);
    }));

  it("supports checklist CRUD, toggle, reorder, max 50 items, AI context visibility, and June isolation", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const card = await createTask(db, pm, project.id, {
        title: "Checklist card",
        estimatedHours: 2,
        priority: "high",
        descriptionDoc: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Rich description" }] }],
        },
      });
      expect(card.description).toBe("Rich description");

      const item1 = await addChecklistItem(db, pm, card.id, { title: "First step" });
      const item2 = await addChecklistItem(db, pm, card.id, { title: "Second step" });
      await updateChecklistItem(db, pm, card.id, item1.id, { completed: true });
      await updateChecklistItem(db, pm, card.id, item2.id, { beforeId: item1.id });

      const items = await listChecklists(db, pm, card.id);
      expect(items.map((i) => i.title)).toEqual(["Second step", "First step"]);
      expect(items.find((i) => i.id === item1.id)?.completed).toBe(true);

      const page = await getCardPage(db, pm, card.id);
      expect(page.checklists).toHaveLength(2);
      expect(page.task.checklist).toEqual({ done: 1, total: 2 });

      // AI context includes checklist progress & changes hash, excludes position
      const ctx1 = await buildProjectContext(db, project.id);
      const aiCard = ctx1.facts.cards.find((c) => c.id === card.id)!;
      expect(aiCard.checklist).toEqual({ done: 1, total: 2 });
      expect("position" in aiCard).toBe(false);
      const hash1 = contextHash(ctx1);

      await updateChecklistItem(db, pm, card.id, item2.id, { completed: true });
      const ctx2 = await buildProjectContext(db, project.id);
      expect(contextHash(ctx2)).not.toBe(hash1);

      const compact = await buildCompactSnapshot(db, project.id);
      expect(compact?.snapshot.openCards.find((c) => c.id === card.id)?.checklist).toEqual({
        done: 2,
        total: 2,
      });

      // June isolation: checklists, position, descriptionDoc NEVER leak to June
      await addClientWork(db, pm, project.id, { type: "cover", name: "Cover Design" });
      const { context: juneCtx } = await buildAgentContext(db, project.id);
      const juneJson = JSON.stringify(juneCtx);
      expect(juneJson).not.toContain("First step");
      expect(juneJson).not.toContain("Rich description");
      expect(juneJson).not.toContain("checklist");
      expect(juneJson).not.toContain("descriptionDoc");

      // Max 50 items guard
      for (let i = 2; i < MAX_CHECKLIST_ITEMS; i++) {
        await addChecklistItem(db, pm, card.id, { title: `Item ${i + 1}` });
      }
      await expect(addChecklistItem(db, pm, card.id, { title: "Item 51" })).rejects.toThrow(
        /at most 50/i,
      );

      await deleteChecklistItem(db, pm, card.id, item1.id);
      expect((await listChecklists(db, pm, card.id)).length).toBe(49);
    }));

  it("enforces bulk update atomicity and stage-gate refusals", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const worker = await addStaff(db, "production_member", { name: "Worker" });
      const internal = await createTask(db, pm, project.id, {
        title: "Internal work",
        estimatedHours: 2,
        priority: "medium",
        ownerId: worker.id,
      });
      const clientWork = await addClientWork(db, pm, project.id, {
        type: "cover",
        name: "Client cover",
      });
      await updateTask(db, pm, clientWork.id, { addMemberIds: [worker.id] });

      // Worker cannot move client work to "waiting" (client-managed stage): entire bulk call must fail atomically
      await expect(
        bulkUpdateTasks(db, worker, {
          taskIds: [internal.id, clientWork.id],
          stage: "waiting",
        }),
      ).rejects.toThrow(/account management/i);

      // Verify internal card was NOT moved
      const [internalRow] = await db.select().from(tasks).where(eq(tasks.id, internal.id));
      expect(internalRow.stage).toBe("todo");

      // PM can bulk move both to in_progress
      const updated = await bulkUpdateTasks(db, pm, {
        taskIds: [internal.id, clientWork.id],
        stage: "in_progress",
      });
      expect(updated.every((t) => t.stage === "in_progress")).toBe(true);
    }));

  it("guards project member removal with 409 Conflict and supports atomic reassignment", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const alice = await addStaff(db, "production_member", { name: "Alice" });
      const bob = await addStaff(db, "production_member", { name: "Bob" });

      await addProjectMembers(db, pm, project.id, { staffIds: [alice.id, bob.id] });
      const card = await createTask(db, pm, project.id, {
        title: "Alice card",
        estimatedHours: 3,
        priority: "medium",
        ownerId: alice.id,
      });
      const otherCard = await createTask(db, pm, project.id, {
        title: "Bob card",
        estimatedHours: 1,
        priority: "low",
        ownerId: bob.id,
        memberIds: [alice.id],
      });

      await expect(removeProjectMember(db, pm, project.id, alice.id)).rejects.toMatchObject({
        status: 409,
      });

      const res = await removeProjectMember(db, pm, project.id, alice.id, {
        reassignToId: bob.id,
      });
      expect(res).toEqual({ removed: true, reassignedCount: 1 });

      const [reassigned] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      expect(reassigned.assigneeId).toBe(bob.id);

      const remainingTaskMembers = await db
        .select()
        .from(taskMembers)
        .where(and(eq(taskMembers.taskId, otherCard.id), eq(taskMembers.staffId, alice.id)));
      expect(remainingTaskMembers).toHaveLength(0);

      const members = await listProjectMembers(db, pm, project.id);
      expect(members.some((m) => m.id === alice.id)).toBe(false);
    }));

  it("filters soft-archived cards from boards, client work, AI context, and AI policy", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const clientCard = await addClientWork(db, pm, project.id, {
        type: "editorial_review",
        name: "Editing pass",
      });

      await archiveTask(db, pm, clientCard.id, { archived: true });

      expect(await listProjectTasks(db, pm, project.id)).toHaveLength(0);
      expect(await listClientWork(db, project.id)).toHaveLength(0);
      expect((await listClientTasks(db, pm, { scope: "all" })).tasks).toHaveLength(0);

      const compact = await buildCompactSnapshot(db, project.id);
      expect(compact?.snapshot.openCards).toHaveLength(0);

      const verdict = await gateCard(db, {
        type: "comment_card",
        projectId: project.id,
        cardId: clientCard.id,
        message: "Checking in",
        now: new Date(),
      });
      expect(verdict.verdict).toBe("drop");
      expect(verdict.reasons.join(" ")).toMatch(/archived/i);
    }));

  it("dedupes unified project files and enforces client_comms.read firewall", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await addManagedProject(db);
      const worker = await addStaff(db, "production_member", { name: "Worker" });
      const card = await createTask(db, pm, project.id, {
        title: "Design task",
        estimatedHours: 2,
        priority: "medium",
        ownerId: worker.id,
      });

      await db.insert(clientFiles).values([
        {
          clientId: client.id,
          projectId: project.id,
          source: "email",
          sourceRef: "msg-1",
          name: "manuscript.docx",
          contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          sizeBytes: 1024,
          storageName: "manuscript-1.docx",
          receivedAt: new Date(),
        },
        {
          clientId: client.id,
          projectId: project.id,
          source: "version",
          sourceRef: "ver-1",
          name: "manuscript.docx",
          contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          sizeBytes: 1024,
          storageName: "manuscript-v1.docx",
          receivedAt: new Date(),
        },
      ]);

      await db.insert(attachments).values({
        taskId: card.id,
        uploadedById: worker.id,
        name: "cover-draft.png",
        contentType: "image/png",
        sizeBytes: 512,
        storageName: "cover-draft-1.png",
      });

      // PM sees deduped client_file (not version) + attachment
      const pmFiles = await listProjectFiles(db, pm, project.id);
      expect(pmFiles.filter((f) => f.kind === "client_file")).toHaveLength(1);
      expect(pmFiles.filter((f) => f.kind === "attachment")).toHaveLength(1);

      // Worker (no client_comms.read) NEVER sees client_files
      const workerFiles = await listProjectFiles(db, worker, project.id);
      expect(workerFiles.filter((f) => f.kind === "client_file")).toHaveLength(0);
      expect(workerFiles.filter((f) => f.kind === "attachment")).toHaveLength(1);

      // Workload strip works for PM
      const strip = await getWorkloadStrip(db, pm);
      expect(strip.ceilingHours).toBeGreaterThan(0);
      expect(strip.staff.some((s) => s.id === worker.id)).toBe(true);
    }));
});
