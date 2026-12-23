// Threaded task comments: replies, inline editing, mention sync, and tombstone deletion.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { comments, notifications } from "../src/db/schema";
import { textComment } from "../src/lib/comment-doc";
import { countVisibleComments, groupCommentThreads } from "../src/lib/comment-threads";
import type { CommentDto } from "../src/lib/domain";
import { addAttachment, listAttachments } from "../src/server/attachments";
import {
  addAiComment,
  addComment,
  deleteComment,
  dismissMention,
  listComments,
  listMyMentions,
  updateComment,
} from "../src/server/comments";
import { createTask, updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const say = (text: string) => textComment([{ type: "text", text }]);

const dto = (id: string, parentId: string | null = null, deleted = false): CommentDto => ({
  id,
  parentId,
  at: "2026-12-01T10:00:00.000Z",
  editedAt: null,
  authorType: "staff",
  authorId: "u1",
  authorName: "Alice",
  body: say(id),
  sources: [],
  deleted,
  canEdit: !deleted,
  canDelete: !deleted,
});

describe("comment thread grouping", () => {
  it("groups replies under root comments while respecting thread sort order", () => {
    const items = [
      dto("c1"),
      dto("r1", "c1"),
      dto("c2"),
      dto("r2", "c1"),
      dto("orphan", "missing"),
    ];
    const oldest = groupCommentThreads(items, "oldest");
    expect(oldest.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([
      ["c1", ["r1", "r2"]],
      ["c2", []],
      ["orphan", []],
    ]);

    const newest = groupCommentThreads(items, "newest");
    expect(newest.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([
      ["orphan", []],
      ["c2", []],
      ["c1", ["r1", "r2"]],
    ]);
  });

  it("counts only non-deleted comments", () => {
    expect(countVisibleComments([dto("c1", null, true), dto("r1", "c1"), dto("c2")])).toBe(2);
  });
});

describe("threaded comments on task cards", () => {
  it("supports replies, flattens reply-to-reply onto the root, and rejects invalid parents", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const worker = await addStaff(db, "employee");
      const task = await createTask(db, pm, project.id, {
        title: "Typeset chapter one",
        ownerId: worker.id,
        estimatedHours: 2,
        priority: "medium",
      });
      const other = await createTask(db, pm, project.id, {
        title: "Cover layout",
        ownerId: worker.id,
        estimatedHours: 2,
        priority: "medium",
      });

      const root = await addComment(db, pm, task.id, { body: say("Start here") });
      const firstReply = await addComment(db, worker, task.id, {
        body: say("First reply"),
        parentId: root.id,
      });
      // Replying to a reply attaches to the root thread.
      const secondReply = await addComment(db, pm, task.id, {
        body: say("Reply to reply"),
        parentId: firstReply.id,
      });
      expect(secondReply.parentId).toBe(root.id);

      const list = await listComments(db, worker, task.id);
      expect(list).toHaveLength(3);
      expect(list.map((c) => [c.id, c.parentId])).toEqual(
        expect.arrayContaining([
          [root.id, null],
          [firstReply.id, root.id],
          [secondReply.id, root.id],
        ]),
      );

      // Rejects a parent from another task or an unknown UUID.
      await expect(
        addComment(db, pm, other.id, { body: say("Wrong card"), parentId: root.id }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        addComment(db, pm, task.id, {
          body: say("Missing"),
          parentId: "00000000-0000-4000-8000-000000000000",
        }),
      ).rejects.toMatchObject({ status: 400 });

      // Database check refuses self-parenting.
      await expect(
        db.update(comments).set({ parentId: root.id }).where(eq(comments.id, root.id)),
      ).rejects.toMatchObject({ cause: { constraint: "comments_no_self_parent" } });
    }));

  it("lets only the author edit a comment and syncs mentions", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const alice = await addStaff(db, "employee", { name: "Alice" });
      const bob = await addStaff(db, "employee", { name: "Bob" });
      const task = await createTask(db, pm, project.id, {
        title: "Check proofs",
        ownerId: alice.id,
        estimatedHours: 1,
        priority: "medium",
      });
      await updateTask(db, pm, task.id, { addMemberIds: [bob.id] });

      const root = await addComment(db, alice, task.id, {
        body: textComment([{ type: "mention", attrs: { id: bob.id, label: "Bob" } }, { type: "text", text: " check this" }]),
      });
      expect((await listMyMentions(db, bob)).map((m) => m.commentId)).toEqual([root.id]);

      // Even PM / account management cannot edit someone else's comment.
      await expect(updateComment(db, pm, root.id, { body: say("PM hijack") })).rejects.toMatchObject({
        status: 403,
      });

      // Dismiss Bob's mention, then edit keeping Bob and adding PM; Bob stays dismissed, PM gets notified.
      await dismissMention(db, bob, root.id);
      const updated = await updateComment(db, alice, root.id, {
        body: textComment([
          { type: "mention", attrs: { id: bob.id, label: "Bob" } },
          { type: "text", text: " and " },
          { type: "mention", attrs: { id: pm.id, label: pm.name } },
        ]),
      });
      expect(updated.editedAt).toEqual(expect.any(String));
      expect(await listMyMentions(db, bob)).toHaveLength(0);
      expect((await listMyMentions(db, pm)).map((m) => m.commentId)).toEqual([root.id]);

      // Each rings the bell once, however often the comment is edited, without repeating its words.
      const bells = await db.select().from(notifications).where(eq(notifications.kind, "mention"));
      expect(bells.map((n) => n.recipientId).sort()).toEqual([bob.id, pm.id].sort());
      expect(JSON.stringify(bells)).not.toContain("check this");

      // Removing PM's mention removes it from PM's mentions.
      const finalEdit = await updateComment(db, alice, root.id, { body: say("Never mind") });
      expect(await listMyMentions(db, pm)).toHaveLength(0);

      const list = await listComments(db, alice, task.id);
      expect(list[0]).toMatchObject({ editedAt: finalEdit.editedAt, canEdit: true });
      const asPm = await listComments(db, pm, task.id);
      expect(asPm[0]).toMatchObject({ canEdit: false, canDelete: true });
    }));

  it("tombstones a deleted parent with replies and cleans up once the last reply goes", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const worker = await addStaff(db, "employee");
      const task = await createTask(db, pm, project.id, {
        title: "Thread cleanup",
        ownerId: worker.id,
        estimatedHours: 1,
        priority: "medium",
      });

      const root = await addComment(db, worker, task.id, {
        body: textComment([{ type: "mention", attrs: { id: pm.id, label: pm.name } }, { type: "text", text: " question" }]),
      });
      await addAttachment(db, worker, task.id, {
        name: "root.txt",
        bytes: new TextEncoder().encode("root attachment"),
        commentId: root.id,
      });

      const reply = await addComment(db, pm, task.id, {
        body: textComment([{ type: "mention", attrs: { id: worker.id, label: worker.name } }, { type: "text", text: " answer" }]),
        parentId: root.id,
      });
      await addAttachment(db, pm, task.id, {
        name: "reply.txt",
        bytes: new TextEncoder().encode("reply attachment"),
        commentId: reply.id,
      });

      // Deleting the parent tombstones it, removes its attachment & mention, and keeps the reply intact.
      await deleteComment(db, worker, root.id);
      expect(await listMyMentions(db, pm)).toHaveLength(0);
      expect((await listMyMentions(db, worker)).map((m) => m.commentId)).toEqual([reply.id]);

      const afterParentDelete = await listComments(db, pm, task.id);
      expect(afterParentDelete).toHaveLength(2);
      expect(afterParentDelete.find((c) => c.id === root.id)).toMatchObject({
        id: root.id,
        deleted: true,
        authorName: "",
        canEdit: false,
        canDelete: false,
      });
      expect(afterParentDelete.find((c) => c.id === reply.id)).toMatchObject({
        id: reply.id,
        parentId: root.id,
        deleted: false,
      });
      expect(await listAttachments(db, pm, task.id)).toMatchObject([
        { commentId: reply.id, name: "reply.txt" },
      ]);

      // Cannot edit or attach to a tombstoned parent.
      await expect(updateComment(db, worker, root.id, { body: say("x") })).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        addAttachment(db, worker, task.id, {
          name: "late.txt",
          bytes: new TextEncoder().encode("late"),
          commentId: root.id,
        }),
      ).rejects.toMatchObject({ status: 404 });

      // Deleting the final reply removes both the reply and the tombstoned parent.
      await deleteComment(db, pm, reply.id);
      expect(await listComments(db, pm, task.id)).toEqual([]);
      expect(await db.select().from(comments).where(eq(comments.taskId, task.id))).toEqual([]);
      expect(await listMyMentions(db, worker)).toHaveLength(0);
    }));

  it("posts AI comments with verified sources and mentions that show in My work", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const designer = await addStaff(db, "employee", { name: "Dana Designer" });
      const task = await createTask(db, pm, project.id, {
        title: "Cover",
        ownerId: designer.id,
        estimatedHours: 2,
        priority: "medium",
      });

      const root = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        message: "Client asked for warmer colors on the front.",
        mentionIds: [designer.id],
        sources: [{ kind: "handoff", label: "Sales handoff", quote: "Warm autumn palette" }],
      });
      const reply = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        parentId: root.id,
        message: "Follow-up from review.",
        mentionIds: [pm.id],
        sources: [],
      });

      expect(reply.parentId).toBe(root.id);
      // The card's owner is told about every AI comment on their card, newest first.
      expect((await listMyMentions(db, designer)).map((m) => [m.commentId, m.authorName])).toEqual([
        [reply.id, "AI Assistant"],
        [root.id, "AI Assistant"],
      ]);

      const bells = await db.select().from(notifications).where(eq(notifications.recipientId, pm.id));
      expect(bells).toMatchObject([
        { kind: "mention", title: "AI Assistant mentioned you on Cover", href: `/projects/${project.id}/tasks/${task.id}` },
      ]);

      const list = await listComments(db, designer, task.id);
      expect(list.find((c) => c.id === root.id)).toMatchObject({
        authorType: "ai",
        authorName: "AI Assistant",
        canEdit: false,
        canDelete: false,
        sources: [{ kind: "handoff", label: "Sales handoff", quote: "Warm autumn palette" }],
      });

      // Only account management can delete AI comments.
      await expect(deleteComment(db, designer, reply.id)).rejects.toMatchObject({ status: 403 });
      await deleteComment(db, pm, reply.id);
      expect((await listComments(db, pm, task.id)).some((c) => c.id === reply.id)).toBe(false);
    }));
});

describe("the AI's comments on a card", () => {
  const brief = { kind: "brief" as const, briefType: "cover_design" as const, label: "Book Cover Design Brief" };

  it("always tags the card's owner, leaves tag words out of the text, and says a thing once", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const designer = await addStaff(db, "employee");
      const task = await createTask(db, pm, project.id, {
        title: "Cover",
        ownerId: designer.id,
        estimatedHours: 1,
        priority: "medium",
      });
      const posted = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        message: "@owner @pm The cover brief is in: a dark harbour at night.",
        mentionIds: [pm.id],
        sources: [brief],
      });
      expect(posted.repeated).toBeUndefined();
      expect(new Set(posted.mentionedIds)).toEqual(new Set([pm.id, designer.id]));
      const [first] = await listComments(db, pm, task.id);
      expect(JSON.stringify(first.body)).not.toMatch(/@owner|@pm/);
      expect(JSON.stringify(first.body)).toContain("The cover brief is in: a dark harbour at night.");

      // The same point from the same brief, in other words: not said twice.
      const again = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        message: "Cover brief received: the harbour should be dark, at night.",
        mentionIds: [],
        sources: [brief],
      });
      expect(again).toMatchObject({ id: posted.id, repeated: true });
      // A different point from the same brief is said.
      const other = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        message: "Design a foggy harbour with a pier and two boats.",
        mentionIds: [],
        sources: [brief],
      });
      expect(other.repeated).toBeUndefined();
      // The same words with no source: not said twice either.
      const sameWords = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        message: "The cover brief is in: a dark harbour at night.",
        mentionIds: [],
        sources: [],
      });
      expect(sameWords.repeated).toBe(true);
      // A client's feedback a person approved is always posted.
      const feedback = await addAiComment(db, {
        projectId: project.id,
        taskId: task.id,
        message: "Revision feedback from the client: make it darker.",
        mentionIds: [],
        sources: [brief],
        skipRepeats: false,
      });
      expect(feedback.repeated).toBeUndefined();
      expect(await listComments(db, pm, task.id)).toHaveLength(3);
    }));
});
