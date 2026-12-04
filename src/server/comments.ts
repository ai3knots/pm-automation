// Comments on task cards: what staff say to each other. Internal, never part of
// what a voice agent is given, and never copied to the timeline, so that one
// written by mistake can be removed altogether.
import { and, asc, desc, eq, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { commentMentions, comments, projects, staffUsers, tasks } from "../db/schema";
import { CommentDocError, mentionedIds, nameMentions, plainText, readCommentDoc } from "../lib/comment-doc";
import { dateIn } from "../lib/dates";
import type { CommentDto, MentionDto, StaffDto } from "../lib/domain";
import { managesAccounts } from "../lib/roles";
import { removeStoredFile } from "./attachment-store";
import { releaseCommentFiles } from "./attachments";
import { AppError } from "./errors";
import { readableBy, readersOf, requireCard } from "./tasks";
import { businessTimeZone } from "./time-zone";
import { commentCreate, parse, parseId } from "./validation";

/** Its author or an account manager may take a comment down. */
const canDelete = (actor: StaffDto, authorId: string) =>
  actor.id === authorId || managesAccounts(actor.role);

/** A card's comments, oldest first. The caller has checked that the card may be read. */
export async function listComments(db: Db, actor: StaffDto, taskId: string): Promise<CommentDto[]> {
  const rows = await db
    .select({ comment: comments, authorName: staffUsers.name })
    .from(comments)
    .innerJoin(staffUsers, eq(comments.authorId, staffUsers.id))
    .where(eq(comments.taskId, taskId))
    .orderBy(asc(comments.createdAt), asc(comments.id));
  return rows.map(({ comment, authorName }) => ({
    id: comment.id,
    at: comment.createdAt.toISOString(),
    authorName,
    body: comment.body,
    canDelete: canDelete(actor, comment.authorId),
  }));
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
  const doc = read(parse(commentCreate, input).body);
  return db.transaction(async (tx) => {
    const card = await requireCard(tx, actor, taskId);
    const mentioned = mentionedIds(doc);
    const names = new Map(
      mentioned.length > 0 ? (await readersOf(tx, card)).map((p) => [p.id, p.name]) : [],
    );
    if (mentioned.some((id) => !names.has(id))) {
      throw new AppError(400, "Only people who can see this card can be mentioned on it");
    }
    const [comment] = await tx
      .insert(comments)
      .values({ taskId: card.id, authorId: actor.id, body: nameMentions(doc, names) })
      .returning({ id: comments.id });
    const called = mentioned.filter((id) => id !== actor.id);
    if (called.length > 0) {
      await tx
        .insert(commentMentions)
        .values(called.map((staffId) => ({ commentId: comment.id, staffId })));
    }
    return { id: comment.id };
  });
}

export async function deleteComment(db: Db, actor: StaffDto, commentId: string) {
  const { id, files } = await db.transaction(async (tx) => {
    const [comment] = await tx
      .select()
      .from(comments)
      .where(eq(comments.id, parseId(commentId)))
      .for("update");
    if (!comment) throw new AppError(404, "Comment not found");
    await requireCard(tx, actor, comment.taskId);
    if (!canDelete(actor, comment.authorId)) {
      throw new AppError(403, "Only its author or an account manager can delete a comment");
    }
    const files = await releaseCommentFiles(tx, actor, comment.id);
    await tx.delete(comments).where(eq(comments.id, comment.id));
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
    .innerJoin(staffUsers, eq(comments.authorId, staffUsers.id))
    .where(
      and(
        eq(commentMentions.staffId, staff.id),
        isNull(commentMentions.dismissedAt),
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
      authorName,
      day: dateIn(zone, comment.createdAt),
      excerpt: words.length > 160 ? `${words.slice(0, 160).trimEnd()}…` : words,
    };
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
