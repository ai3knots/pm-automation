// Files on task cards. Anyone who can read a card may add one and download it.
// Removing one deletes the file and keeps the record of who added and removed it.
// Like comments, they are internal and no part of what a voice agent is given,
// unless an account manager explicitly marks a file on client work as sent to the client,
// whether it is on the card itself or came with a comment.
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { attachments, clientFiles, comments, staffUsers, tasks } from "../db/schema";
import { cleanFileName, extensionOf, FILE_TYPES, fileRefusal } from "../lib/attachments";
import type { AttachmentDto, StaffDto } from "../lib/domain";
import { managesAccounts } from "../lib/roles";
import { readStoredFile, removeStoredFile, storeFile } from "./attachment-store";
import { AppError } from "./errors";
import { repeatedFiles } from "./repeated-files";
import { requireCard } from "./tasks";
import { attachmentSentUpdate, parse, parseId } from "./validation";

/** Whoever added a file, or an account manager, may remove it. */
const canRemove = (actor: StaffDto, uploaderId: string | null) =>
  actor.id === uploaderId || managesAccounts(actor.role);

/** A card's files, oldest first. The caller has checked that the card may be read. */
export async function listAttachments(
  db: Db,
  actor: StaffDto,
  taskId: string,
): Promise<AttachmentDto[]> {
  const [card] = await db
    .select({ clientType: tasks.clientType })
    .from(tasks)
    .where(eq(tasks.id, taskId));
  const isClient = card?.clientType !== null && card?.clientType !== undefined;
  const manages = managesAccounts(actor.role);
  const rows = await db
    .select({ file: attachments, uploadedBy: staffUsers.name })
    .from(attachments)
    // A file from the ERP may have no uploader here.
    .leftJoin(staffUsers, eq(attachments.uploadedById, staffUsers.id))
    .where(and(eq(attachments.taskId, taskId), isNull(attachments.removedAt)))
    .orderBy(asc(attachments.createdAt), asc(attachments.id));
  const repeats = await repeatedFiles(rows.map((row) => row.file));
  const sameAs = (id: string) => {
    const earlier = repeats.get(id);
    return earlier ? { name: earlier.name, at: earlier.createdAt.toISOString() } : null;
  };
  return rows.map(({ file, uploadedBy }) => ({
    id: file.id,
    commentId: file.commentId,
    name: file.name,
    kind: extensionOf(file.name).toUpperCase(),
    sizeBytes: file.sizeBytes,
    at: file.createdAt.toISOString(),
    uploadedBy: uploadedBy ?? file.externalUploader ?? "ERP",
    canRemove: canRemove(actor, file.uploadedById),
    sentToClientAt: file.sentToClientAt?.toISOString() ?? null,
    canMarkSent: manages && isClient,
    sameAs: sameAs(file.id),
  }));
}

type Upload = { name: string; bytes: Uint8Array; commentId?: string | null };

export async function addAttachment(db: Db, actor: StaffDto, taskId: string, upload: Upload) {
  const refusal = fileRefusal(upload.name, upload.bytes.byteLength);
  if (refusal) throw new AppError(400, refusal);
  const name = cleanFileName(upload.name);
  const commentId = upload.commentId ? parseId(upload.commentId) : null;

  // Everything is checked before anything is written to disk.
  const card = await requireCard(db, actor, taskId);
  if (commentId) {
    const [comment] = await db.select().from(comments).where(eq(comments.id, commentId));
    if (!comment || comment.taskId !== card.id || comment.deletedAt !== null) {
      throw new AppError(404, "Comment not found");
    }
    if (comment.authorId !== actor.id) {
      throw new AppError(403, "Files can be added to a comment only by its author");
    }
  }
  const storageName = await storeFile(upload.bytes);
  try {
    const [file] = await db
      .insert(attachments)
      .values({
        taskId: card.id,
        commentId,
        uploadedById: actor.id,
        name,
        contentType: FILE_TYPES[extensionOf(name)],
        sizeBytes: upload.bytes.byteLength,
        storageName,
      })
      .returning({ id: attachments.id });
    return { id: file.id };
  } catch (error) {
    await removeStoredFile(storageName);
    throw error;
  }
}

/** A file still on a card this person can read. */
async function requireAttachment(db: Db, actor: StaffDto, id: string) {
  const [file] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, parseId(id)), isNull(attachments.removedAt)));
  if (!file) throw new AppError(404, "File not found");
  // To someone who cannot read the card, its files do not exist either.
  await requireCard(db, actor, file.taskId).catch((error) => {
    throw error instanceof AppError ? new AppError(404, "File not found") : error;
  });
  return file;
}

export async function openAttachment(db: Db, actor: StaffDto, id: string) {
  const file = await requireAttachment(db, actor, id);
  const bytes = await readStoredFile(file.storageName);
  if (!bytes) throw new AppError(404, "That file is missing from storage");
  return { name: file.name, contentType: file.contentType, bytes };
}

async function unindexSentFile(db: Db, attachmentId: string) {
  const removed = await db
    .delete(clientFiles)
    .where(and(eq(clientFiles.source, "version"), eq(clientFiles.sourceRef, attachmentId)))
    .returning({ storageName: clientFiles.storageName });
  for (const row of removed) {
    if (row.storageName) await removeStoredFile(row.storageName);
  }
}

export async function markAttachmentSent(
  db: Db,
  actor: StaffDto,
  id: string,
  input: unknown,
) {
  if (!managesAccounts(actor.role)) {
    throw new AppError(403, "Only account management can mark files as sent to the client");
  }
  const { sent } = parse(attachmentSentUpdate, input);
  const file = await requireAttachment(db, actor, id);
  const [card] = await db
    .select({ clientType: tasks.clientType })
    .from(tasks)
    .where(eq(tasks.id, file.taskId));
  if (!card?.clientType) {
    throw new AppError(400, "Only files on client work can be marked as sent to the client");
  }
  const sentToClientAt = sent ? (file.sentToClientAt ?? new Date()) : null;
  const sentToClientById = sent ? (file.sentToClientById ?? actor.id) : null;
  await db
    .update(attachments)
    .set({ sentToClientAt, sentToClientById })
    .where(eq(attachments.id, file.id));
  if (!sent) await unindexSentFile(db, file.id);
  return { id: file.id, sentToClientAt: sentToClientAt?.toISOString() ?? null };
}

export async function removeAttachment(db: Db, actor: StaffDto, id: string) {
  const file = await requireAttachment(db, actor, id);
  if (!canRemove(actor, file.uploadedById)) {
    throw new AppError(403, "Only whoever added a file, or an account manager, can remove it");
  }
  await db
    .update(attachments)
    .set({ removedAt: new Date(), removedById: actor.id })
    .where(eq(attachments.id, file.id));
  await unindexSentFile(db, file.id);
  await removeStoredFile(file.storageName);
  return { id: file.id };
}

/**
 * Files on this book's cards, read to go out with an email. A file that is not on one
 * of its cards, or has been removed, does not exist here.
 */
export async function filesToEmail(db: Db, projectId: string, ids: string[]) {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return [];
  const rows = await db
    .select({ file: attachments })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .where(
      and(
        inArray(attachments.id, wanted),
        eq(tasks.projectId, projectId),
        isNull(attachments.removedAt),
      ),
    );
  if (rows.length !== wanted.length) throw new AppError(404, "File not found");
  return Promise.all(
    rows.map(async ({ file }) => {
      const bytes = await readStoredFile(file.storageName);
      if (!bytes) throw new AppError(404, `${file.name} is missing from storage`);
      return { id: file.id, name: file.name, contentType: file.contentType, bytes: new Uint8Array(bytes) };
    }),
  );
}

/** Files that went to the client by email: those on client work are marked sent. */
export async function markEmailedFiles(db: Db, actor: StaffDto, ids: string[], now = new Date()) {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: attachments.id })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .where(
      and(
        inArray(attachments.id, ids),
        isNull(attachments.removedAt),
        isNull(attachments.sentToClientAt),
        isNotNull(tasks.clientType),
      ),
    );
  if (rows.length === 0) return [];
  const marked = rows.map((row) => row.id);
  await db
    .update(attachments)
    .set({ sentToClientAt: now, sentToClientById: actor.id })
    .where(inArray(attachments.id, marked));
  return marked;
}

/**
 * Marks a comment's files removed, and returns where they are kept, to be deleted
 * once the comment has gone for good. A file that was sent to the client is the record
 * of what they got, so it stays on the card, no longer with the comment.
 */
export async function releaseCommentFiles(db: Db, actor: StaffDto, commentId: string) {
  await db
    .update(attachments)
    .set({ commentId: null })
    .where(
      and(
        eq(attachments.commentId, commentId),
        isNull(attachments.removedAt),
        isNotNull(attachments.sentToClientAt),
      ),
    );
  const released = await db
    .update(attachments)
    .set({ removedAt: new Date(), removedById: actor.id })
    .where(and(eq(attachments.commentId, commentId), isNull(attachments.removedAt)))
    .returning({ storageName: attachments.storageName });
  return released.map((file) => file.storageName);
}
