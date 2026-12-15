// Comments on task cards: what staff say to each other. Internal, never part of
// what a voice agent is given, and never copied to the timeline, so that one
// written by mistake can be removed altogether.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { commentMentions, comments, projects, staffUsers, tasks } from "../db/schema";
import {
  CommentDocError,
  type InlineNode,
  mentionedIds,
  nameMentions,
  plainText,
  readCommentDoc,
  textComment,
} from "../lib/comment-doc";
import type { CommentSource } from "../lib/comment-sources";
import { dateIn } from "../lib/dates";
import type { CommentDto, MentionDto, StaffDto } from "../lib/domain";
import { managesAccounts } from "../lib/roles";
import { removeStoredFile } from "./attachment-store";
import { releaseCommentFiles } from "./attachments";
import { AppError } from "./errors";
import { readableBy, readersOf, requireCard } from "./tasks";
import { businessTimeZone } from "./time-zone";
import { commentCreate, commentUpdate, parse, parseId } from "./validation";

/** Its author or an account manager may take a comment down. */
const canDelete = (actor: StaffDto, authorType: "staff" | "ai", authorId: string | null) =>
  managesAccounts(actor.role) || (authorType === "staff" && actor.id === authorId);

/** A card's comments, oldest first. The caller has checked that the card may be read. */
export async function listComments(db: Db, actor: StaffDto, taskId: string): Promise<CommentDto[]> {
  const rows = await db
    .select({ comment: comments, authorName: staffUsers.name })
    .from(comments)
    .leftJoin(staffUsers, eq(comments.authorId, staffUsers.id))
    .where(eq(comments.taskId, taskId))
    .orderBy(asc(comments.createdAt), asc(comments.id));
  return rows.map(({ comment, authorName }) =>
    comment.deletedAt !== null
      ? {
          id: comment.id,
          parentId: comment.parentId,
          at: comment.createdAt.toISOString(),
          editedAt: null,
          authorType: comment.authorType,
          authorId: "",
          authorName: "",
          body: { type: "doc", content: [] },
          sources: [],
          deleted: true,
          canEdit: false,
          canDelete: false,
        }
      : {
          id: comment.id,
          parentId: comment.parentId,
          at: comment.createdAt.toISOString(),
          editedAt: comment.editedAt?.toISOString() ?? null,
          authorType: comment.authorType,
          authorId: comment.authorId ?? "",
          authorName: comment.authorType === "ai" ? "AI Assistant" : (authorName ?? "Staff"),
          body: comment.body,
          sources: comment.sources ?? [],
          deleted: false,
          canEdit: comment.authorType === "staff" && actor.id === comment.authorId,
          canDelete: canDelete(actor, comment.authorType, comment.authorId),
        },
  );
}

function read(body: unknown) {
  try {
    return readCommentDoc(body);
  } catch (error) {
    if (error instanceof CommentDocError) throw new AppError(400, error.message);
    throw error;
  }
}

export async function addComment(db: Db, actor: StaffDto, taskId: string, input: unknown) {
  const { body, parentId } = parse(commentCreate, input);
  const doc = read(body);
  return db.transaction(async (tx) => {
    const card = await requireCard(tx, actor, taskId);
    let resolvedParentId: string | null = null;
    if (parentId) {
      const [parent] = await tx
        .select({ id: comments.id, taskId: comments.taskId, parentId: comments.parentId })
        .from(comments)
        .where(eq(comments.id, parseId(parentId)));
      if (!parent || parent.taskId !== card.id) {
        throw new AppError(400, "Parent comment not found on this card");
      }
      // Single-level threads: replying to a reply attaches to the root thread.
      const rootId = parent.parentId ?? parent.id;
      if (rootId !== parent.id) {
        const [root] = await tx
          .select({ id: comments.id, taskId: comments.taskId })
          .from(comments)
          .where(eq(comments.id, rootId));
        if (!root || root.taskId !== card.id) {
          throw new AppError(400, "Parent comment not found on this card");
        }
      }
      resolvedParentId = rootId;
    }

    const mentioned = mentionedIds(doc);
    const names = new Map(
      mentioned.length > 0 ? (await readersOf(tx, card)).map((p) => [p.id, p.name]) : [],
    );
    if (mentioned.some((id) => !names.has(id))) {
      throw new AppError(400, "Only people who can see this card can be mentioned on it");
    }
    const [comment] = await tx
      .insert(comments)
      .values({
        taskId: card.id,
        parentId: resolvedParentId,
        authorId: actor.id,
        body: nameMentions(doc, names),
      })
      .returning({ id: comments.id });
    const called = mentioned.filter((id) => id !== actor.id);
    if (called.length > 0) {
      await tx
        .insert(commentMentions)
        .values(called.map((staffId) => ({ commentId: comment.id, staffId })));
    }
    return { id: comment.id, parentId: resolvedParentId };
  });
}

export async function updateComment(db: Db, actor: StaffDto, commentId: string, input: unknown) {
  const doc = read(parse(commentUpdate, input).body);
  return db.transaction(async (tx) => {
    const [comment] = await tx
      .select()
      .from(comments)
      .where(eq(comments.id, parseId(commentId)))
      .for("update");
    if (!comment || comment.deletedAt !== null) throw new AppError(404, "Comment not found");
    const card = await requireCard(tx, actor, comment.taskId);
    if (comment.authorType !== "staff" || comment.authorId !== actor.id) {
      throw new AppError(403, "Only its author can edit a comment");
    }
    const mentioned = mentionedIds(doc);
    const names = new Map(
      mentioned.length > 0 ? (await readersOf(tx, card)).map((p) => [p.id, p.name]) : [],
    );
    if (mentioned.some((id) => !names.has(id))) {
      throw new AppError(400, "Only people who can see this card can be mentioned on it");
    }
    const editedAt = new Date();
    await tx
      .update(comments)
      .set({ body: nameMentions(doc, names), editedAt })
      .where(eq(comments.id, comment.id));

    const nextCalled = mentioned.filter((id) => id !== actor.id);
    const existingRows = await tx
      .select({ staffId: commentMentions.staffId })
      .from(commentMentions)
      .where(eq(commentMentions.commentId, comment.id));
    const existing = existingRows.map((r) => r.staffId);
    const removed = existing.filter((id) => !nextCalled.includes(id));
    const added = nextCalled.filter((id) => !existing.includes(id));
    if (removed.length > 0) {
      await tx
        .delete(commentMentions)
        .where(
          and(
            eq(commentMentions.commentId, comment.id),
            inArray(commentMentions.staffId, removed),
          ),
        );
    }
    if (added.length > 0) {
      await tx
        .insert(commentMentions)
        .values(added.map((staffId) => ({ commentId: comment.id, staffId })))
        .onConflictDoNothing();
    }
    return { id: comment.id, editedAt: editedAt.toISOString() };
  });
}

export async function deleteComment(db: Db, actor: StaffDto, commentId: string) {
  const { id, files } = await db.transaction(async (tx) => {
    const [comment] = await tx
      .select()
      .from(comments)
      .where(eq(comments.id, parseId(commentId)))
      .for("update");
    if (!comment || comment.deletedAt !== null) throw new AppError(404, "Comment not found");
    await requireCard(tx, actor, comment.taskId);
    if (!canDelete(actor, comment.authorType, comment.authorId)) {
      throw new AppError(403, "Only its author or an account manager can delete a comment");
    }
    const files = await releaseCommentFiles(tx, actor, comment.id);
    const [hasReply] = await tx
      .select({ id: comments.id })
      .from(comments)
      .where(eq(comments.parentId, comment.id))
      .limit(1);
    if (hasReply) {
      // Keep the thread intact as a tombstone while replies remain under it.
      await tx
        .update(comments)
        .set({ body: { type: "doc", content: [] }, sources: null, deletedAt: new Date(), editedAt: null })
        .where(eq(comments.id, comment.id));
      await tx.delete(commentMentions).where(eq(commentMentions.commentId, comment.id));
    } else {
      await tx.delete(comments).where(eq(comments.id, comment.id));
      if (comment.parentId) {
        const [parent] = await tx
          .select({ id: comments.id, deletedAt: comments.deletedAt })
          .from(comments)
          .where(eq(comments.id, comment.parentId));
        if (parent?.deletedAt !== null && parent?.deletedAt !== undefined) {
          const [remaining] = await tx
            .select({ id: comments.id })
            .from(comments)
            .where(eq(comments.parentId, parent.id))
            .limit(1);
          if (!remaining) {
            await tx.delete(comments).where(eq(comments.id, parent.id));
          }
        }
      }
    }
    return { id: comment.id, files };
  });
  // Only once the deletion has been saved, so a refused one loses nothing.
  await Promise.all(files.map(removeStoredFile));
  return { id };
}

/** Comments that call on this person, on cards they can still read. */
export async function listMyMentions(db: Db, staff: StaffDto): Promise<MentionDto[]> {
  const rows = await db
    .select({
      comment: comments,
      taskTitle: tasks.title,
      projectId: tasks.projectId,
      bookTitle: projects.bookTitle,
      authorName: staffUsers.name,
    })
    .from(commentMentions)
    .innerJoin(comments, eq(commentMentions.commentId, comments.id))
    .innerJoin(tasks, eq(comments.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(staffUsers, eq(comments.authorId, staffUsers.id))
    .where(
      and(
        eq(commentMentions.staffId, staff.id),
        isNull(commentMentions.dismissedAt),
        isNull(comments.deletedAt),
        readableBy(db, staff),
      ),
    )
    .orderBy(desc(comments.createdAt))
    .limit(20);
  const zone = businessTimeZone();
  return rows.map(({ comment, taskTitle, projectId, bookTitle, authorName }) => {
    const words = plainText(comment.body);
    return {
      commentId: comment.id,
      taskId: comment.taskId,
      projectId,
      taskTitle,
      bookTitle,
      authorName: comment.authorType === "ai" ? "AI Assistant" : (authorName ?? "Staff"),
      day: dateIn(zone, comment.createdAt),
      excerpt: words.length > 160 ? `${words.slice(0, 160).trimEnd()}…` : words,
    };
  });
}

/** Most recent top-level AI thread on a card, so related feedback stays in one thread. */
export async function findRecentAiThread(db: Db, taskId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: comments.id })
    .from(comments)
    .where(
      and(
        eq(comments.taskId, taskId),
        isNull(comments.parentId),
        eq(comments.authorType, "ai"),
        isNull(comments.deletedAt),
      ),
    )
    .orderBy(desc(comments.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/** Posts an AI-authored comment or thread reply with verified staff @mentions and grounded sources. */
export async function addAiComment(
  db: Db,
  input: {
    projectId: string;
    taskId: string;
    parentId?: string | null;
    message: string;
    mentionIds: string[];
    sources: CommentSource[];
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [card] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, parseId(input.taskId)), eq(tasks.projectId, parseId(input.projectId))));
    if (!card || card.stage === "cancelled") {
      throw new AppError(404, "Task not found");
    }

    let resolvedParentId: string | null = null;
    if (input.parentId) {
      const [parent] = await tx
        .select({ id: comments.id, taskId: comments.taskId, parentId: comments.parentId })
        .from(comments)
        .where(eq(comments.id, parseId(input.parentId)));
      if (parent && parent.taskId === card.id) {
        const rootId = parent.parentId ?? parent.id;
        if (rootId === parent.id) {
          resolvedParentId = rootId;
        } else {
          const [root] = await tx
            .select({ id: comments.id, taskId: comments.taskId })
            .from(comments)
            .where(eq(comments.id, rootId));
          if (root && root.taskId === card.id) resolvedParentId = rootId;
        }
      }
    }

    const readers = await readersOf(tx, card);
    const readerMap = new Map(readers.map((p) => [p.id, p.name]));
    const validMentionIds = [...new Set(input.mentionIds)].filter((id) => readerMap.has(id));

    const lines = input.message
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const paragraphs: InlineNode[][] = [];
    const mentionNodes: InlineNode[] = validMentionIds.flatMap((id, index) => [
      ...(index > 0 ? [{ type: "text" as const, text: " " }] : []),
      { type: "mention" as const, attrs: { id, label: readerMap.get(id)! } },
    ]);
    if (lines.length === 0) {
      paragraphs.push(mentionNodes.length > 0 ? mentionNodes : [{ type: "text", text: "Update noted." }]);
    } else {
      lines.forEach((line, index) => {
        if (index === 0 && mentionNodes.length > 0) {
          paragraphs.push([...mentionNodes, { type: "text", text: ` ${line}` }]);
        } else {
          paragraphs.push([{ type: "text", text: line }]);
        }
      });
    }
    const doc = readCommentDoc(textComment(...paragraphs));

    const [created] = await tx
      .insert(comments)
      .values({
        taskId: card.id,
        parentId: resolvedParentId,
        authorType: "ai",
        authorId: null,
        body: doc,
        sources: input.sources.length > 0 ? input.sources : null,
        createdAt: now,
      })
      .returning({ id: comments.id });

    if (validMentionIds.length > 0) {
      await tx
        .insert(commentMentions)
        .values(validMentionIds.map((staffId) => ({ commentId: created.id, staffId })));
    }
    return { id: created.id, parentId: resolvedParentId, mentionedIds: validMentionIds };
  });
}

/** Sets aside a mention of oneself. */
export async function dismissMention(db: Db, staff: StaffDto, commentId: string) {
  const dismissed = await db
    .update(commentMentions)
    .set({ dismissedAt: new Date() })
    .where(
      and(
        eq(commentMentions.commentId, parseId(commentId)),
        eq(commentMentions.staffId, staff.id),
      ),
    )
    .returning({ commentId: commentMentions.commentId });
  if (dismissed.length === 0) throw new AppError(404, "Mention not found");
  return { id: dismissed[0].commentId };
}
