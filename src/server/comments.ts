// Comments on task cards: what staff say to each other. Internal, never part of
// what a voice agent is given, and never copied to the timeline, so that one
// written by mistake can be removed altogether.
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { aiActions, commentMentions, comments, projects, staffUsers, tasks } from "../db/schema";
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
import { endFactsFrom } from "./memory/facts";
import { notify } from "./notifications";
import { readableBy, readersOf, requireCard } from "./tasks";
import { businessTimeZone } from "./time-zone";
import { commentCreate, commentUpdate, parse, parseId } from "./validation";

/** Its author or an account manager may take a comment down. */
const canDelete = (actor: StaffDto, authorType: CommentDto["authorType"], authorId: string | null) =>
  managesAccounts(actor.role) || (authorType === "staff" && actor.id === authorId);

/** Rings the bell of those called. Never holds what was written: a comment taken down is gone everywhere. */
async function tellMentioned(
  tx: Db,
  card: typeof tasks.$inferSelect,
  commentId: string,
  staffIds: string[],
  by: { id: string | null; name: string },
) {
  if (staffIds.length === 0) return;
  const [book] = await tx.select({ title: projects.bookTitle }).from(projects).where(eq(projects.id, card.projectId));
  for (const recipientId of staffIds) {
    await notify(tx, {
      recipientId,
      actorId: by.id,
      actorType: by.id ? "staff" : "ai",
      kind: "mention",
      title: `${by.name} mentioned you on ${card.title}`,
      body: book.title,
      href: `/projects/${card.projectId}/tasks/${card.id}`,
      entityType: "task",
      entityId: card.id,
      dedupeKey: `mention-${commentId}`,
    });
  }
}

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
          authorName: comment.authorType === "ai" ? "AI Assistant" : (authorName ?? comment.externalAuthor ?? "Staff"),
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
      await tellMentioned(tx, card, comment.id, called, actor);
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
      await tellMentioned(tx, card, comment.id, added, actor);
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
    // The AI's comment, taken down: what posted it is undone, so it is not offered as an undo.
    if (comment.authorType === "ai") {
      await tx
        .update(aiActions)
        .set({ undoneAt: new Date(), undoneById: actor.id })
        .where(and(isNull(aiActions.undoneAt), sql`${aiActions.undo}->>'commentId' = ${comment.id}`));
    }
    await endFactsFrom(tx, comment.id, "The comment it came from was deleted");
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
        await readableBy(db, staff),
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
      authorName: comment.authorType === "ai" ? "AI Assistant" : (authorName ?? comment.externalAuthor ?? "Staff"),
      day: dateIn(zone, comment.createdAt),
      excerpt: words.length > 160 ? `${words.slice(0, 160).trimEnd()}…` : words,
    };
  });
}

/** How long an AI comment on a card stands for what it cites: the same thing is not said again. */
export const AI_REPEAT_DAYS = 7;

/** The tag words the AI is asked to choose from, which belong in its tag list, never its text. */
const TAG_WORDS = /@(?:owner|pm|am|members)\b[:,]?[ \t]*/gi;

/** The AI's comment text without stray tag words such as "@owner @pm". */
export const withoutTagWords = (message: string) =>
  message
    .split(/\r?\n/)
    .map((line) => line.replace(TAG_WORDS, "").replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .trim();

const sourceKey = (source: CommentSource) =>
  source.kind === "brief"
    ? // A brief sent again is a new submission, when the source says which one it was.
      `brief:${source.briefType}:${(source as { responseId?: string }).responseId ?? ""}`
    : source.kind === "email"
      ? `email:${source.emailId}`
      : source.kind === "call"
        ? `call:${source.sessionId}`
        : "handoff";

const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The earlier comment already says these words. Its text starts with the people it tags. */
const saysAlready = (earlier: string, words: string) => bare(words).length > 0 && bare(earlier).includes(bare(words));

const COMMON = new Set(["with", "from", "that", "this", "have", "been", "will", "into", "about", "their", "they", "there", "which", "what", "when", "also", "please", "client", "author"]);
/** The words that carry what a comment says, roughly stemmed. */
const meaningWords = (text: string) =>
  new Set(
    bare(text)
      .split(" ")
      .filter((w) => w.length >= 4 && !COMMON.has(w))
      .map((w) => w.replace(/(ions?|ing|ed|es|s)$/, "")),
  );
/** Most of the shorter comment's words are in the other: the same point, in other words. */
function samePointAs(earlier: string, words: string) {
  const x = meaningWords(earlier);
  const y = meaningWords(words);
  const [small, large] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size === 0) return false;
  const shared = [...small].filter((w) => large.has(w)).length;
  return shared >= Math.min(3, small.size) && shared / small.size >= 0.5;
}

/**
 * An AI comment already on the card that a new one would repeat, in the last AI_REPEAT_DAYS: one
 * saying the same words, or citing the same brief, email, call or handoff and making the same
 * point. A different point from the same source is not a repeat. Its id, or null. Two parts of
 * the AI (progress as a form arrives, and the reading of the whole book) would otherwise each
 * say the same thing about it.
 */
export async function repeatedAiComment(
  db: Db,
  taskId: string,
  draft: { message: string; sources: { kind: string }[] },
  now = new Date(),
): Promise<string | null> {
  const recent = await db
    .select({ id: comments.id, body: comments.body, sources: comments.sources })
    .from(comments)
    .where(
      and(
        eq(comments.taskId, taskId),
        eq(comments.authorType, "ai"),
        isNull(comments.deletedAt),
        gte(comments.createdAt, new Date(now.getTime() - AI_REPEAT_DAYS * 86_400_000)),
      ),
    );
  const cited = new Set((draft.sources as CommentSource[]).map(sourceKey));
  const words = withoutTagWords(draft.message);
  const found = recent.find((c) => {
    const text = plainText(c.body);
    if (saysAlready(text, words)) return true;
    return (c.sources ?? []).some((s) => cited.has(sourceKey(s))) && samePointAs(text, words);
  });
  return found?.id ?? null;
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
    /**
     * False for words a person approved to be posted as they are, such as a client's feedback
     * from a call: those are never dropped as a repeat.
     */
    skipRepeats?: boolean;
  },
): Promise<{ id: string; parentId: string | null; mentionedIds: string[]; repeated?: true }> {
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

    const message = withoutTagWords(input.message);
    if (input.skipRepeats !== false) {
      const earlier = await repeatedAiComment(tx, card.id, { message, sources: input.sources }, now);
      if (earlier) return { id: earlier, parentId: null, mentionedIds: [], repeated: true as const };
    }

    const readers = await readersOf(tx, card);
    const readerMap = new Map(readers.map((p) => [p.id, p.name]));
    // The card's owner is always told about a comment on their card.
    const validMentionIds = [...new Set([card.assigneeId, ...input.mentionIds])].filter((id) => readerMap.has(id));

    const lines = message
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
      await tellMentioned(tx, card, created.id, validMentionIds, { id: null, name: "AI Assistant" });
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
