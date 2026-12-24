// Sending a card's comments and files to the ERP, under the name of whoever wrote
// or uploaded them. Only what is added here after sending was switched on goes.
// The AI's comments go under a user made for it there; without one they stay
// here. We change or take down only what we sent.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { attachments, comments, erpLinks, staffUsers, timelineEntries } from "../../db/schema";
import { type CommentDoc, lineText, mentionedIds } from "../../lib/comment-doc";
import type { ErpSynced } from "../../lib/erp";
import { readStoredFile } from "../attachment-store";
import type { ErpWritten } from "./client";
import { aiId, type LinkRow, save, type Sending, took, theirIds } from "./send";

type Comment = typeof comments.$inferSelect;
type Task = { id: string; projectId: string };

/** The ERP would refuse it the same way every time. */
const refusedForGood = (answer: ErpWritten<unknown>) => !answer.ok && (answer.status === 422 || answer.status === 413);

/** Says once that something could not be sent, and leaves it here. */
async function leaveOut(run: Sending, card: LinkRow, task: Task, id: string, said: string) {
  const refused = [...(card.synced?.refused ?? []), id];
  await save(run.db, card, { ...card.synced, refused }, card.version, run.now);
  await run.db.insert(timelineEntries).values({
    projectId: task.projectId,
    taskId: task.id,
    occurredAt: run.now,
    recordedByType: "system",
    kind: "record_change",
    summary: `Not sent to the ERP: ${said}`,
  });
}

async function addLink(db: Db, card: LinkRow, kind: "comment" | "file", localId: string, erpId: number, version: string | null, synced: ErpSynced, now: Date) {
  const [row] = await db
    .insert(erpLinks)
    .values({ kind, localId, erpId, projectId: card.projectId, version, synced, syncedAt: now })
    .onConflictDoNothing()
    .returning();
  return row;
}

/** The record's number there, whether we made it now or in an answer that was lost. */
function madeId(answer: ErpWritten<{ id: number; version?: string | null }>) {
  if (!answer.ok && answer.code === "external_id_exists") return { id: Number(answer.details?.id), version: null };
  const made = took(answer);
  return made && { id: made.id, version: made.version ?? null };
}

async function removeThere(run: Sending, link: LinkRow, path: string) {
  const answer = await run.erp.write("DELETE", path);
  // Already gone there as well.
  if (!answer.ok && answer.status !== 404) took(answer);
  await save(run.db, link, { ...link.synced, gone: true }, link.version, run.now);
  run.sent++;
}

async function sendFiles(run: Sending, card: LinkRow, task: Task, links: LinkRow[]) {
  const rows = await run.db.select().from(attachments).where(eq(attachments.taskId, task.id)).orderBy(asc(attachments.createdAt));
  const ids = theirIds(run.people);
  for (const file of rows) {
    const link = links.find((l) => l.kind === "file" && l.localId === file.id);
    if (link) {
      if (link.synced?.mine && !link.synced.gone && file.removedAt) {
        await removeThere(run, link, `/tasks/${card.erpId}/files/${link.erpId}`);
      }
      continue;
    }
    if (file.removedAt || file.createdAt <= run.since || card.synced?.refused?.includes(file.id)) continue;
    const bytes = await readStoredFile(file.storageName);
    if (!bytes) continue;
    const answer = await run.erp.write<{ id: number }>(
      "POST",
      `/tasks/${card.erpId}/files`,
      { file_name: file.name, file_base64: bytes.toString("base64"), external_id: file.id },
      // The client's own was put on the card by the system.
      file.uploadedById ? ids.get(file.uploadedById) : file.clientFileId ? aiId(run) : undefined,
    );
    if (!answer.ok && refusedForGood(answer)) {
      await leaveOut(run, card, task, file.id, `the file ${file.name}. ${answer.message}`);
      continue;
    }
    const made = madeId(answer);
    if (!made) continue;
    const added = await addLink(run.db, card, "file", file.id, made.id, null, { mine: true }, run.now);
    if (added) links.push(added);
    run.sent++;
  }
}

/** What a comment says in the ERP: their names for the people called, and ours in front if they know no author. */
async function worded(run: Sending, comment: Comment, author: number | undefined) {
  const ids = theirIds(run.people);
  const staff = new Map((await run.db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers)).map((s) => [s.id, s.name]));
  const body = comment.body as CommentDoc;
  let text = lineText(body);
  const mentioned: number[] = [];
  for (const staffId of mentionedIds(body)) {
    const theirs = ids.get(staffId);
    if (theirs === undefined) continue;
    mentioned.push(theirs);
    const erpName = run.people.names.get(theirs);
    const ourName = staff.get(staffId);
    if (erpName && ourName) text = text.replaceAll(`@${ourName}`, `@${erpName}`);
  }
  if (author === undefined && comment.authorId) text = `${staff.get(comment.authorId) ?? "Someone"}: ${text}`;
  return { comment: text, mention_user_ids: mentioned };
}

async function sendComments(run: Sending, card: LinkRow, task: Task, links: LinkRow[]) {
  const rows = await run.db
    .select()
    .from(comments)
    .where(and(eq(comments.taskId, task.id), inArray(comments.authorType, ["staff", "ai"])))
    .orderBy(asc(comments.createdAt));
  const ids = theirIds(run.people);
  const ai = aiId(run);
  for (const comment of rows) {
    const byAi = comment.authorType === "ai";
    const link = links.find((l) => l.kind === "comment" && l.localId === comment.id);
    const words = lineText(comment.body as CommentDoc);
    const author = byAi ? ai : comment.authorId ? ids.get(comment.authorId) : undefined;
    if (link) {
      if (!link.synced?.mine || link.synced.gone) continue;
      const path = `/tasks/${card.erpId}/comments/${link.erpId}`;
      if (comment.deletedAt) {
        await removeThere(run, link, path);
        continue;
      }
      if (link.synced.ours === words || (byAi && !ai)) continue;
      // Refused as out of date, it waits for the edit made there to be read.
      const written = took(
        await run.erp.write<{ version: string | null }>(
          "PATCH",
          path,
          { ...(await worded(run, comment, author)), ...(link.version && { expected_version: link.version }) },
          author,
        ),
      );
      if (!written) continue;
      await save(run.db, link, { ...link.synced, ours: words }, written.version, run.now);
      run.sent++;
      continue;
    }
    if (byAi && !ai) continue;
    // One with no words is only its files, which have gone on their own.
    if (comment.deletedAt || !words || comment.createdAt <= run.since || card.synced?.refused?.includes(comment.id)) continue;
    const files = await run.db.select({ id: attachments.id }).from(attachments).where(eq(attachments.commentId, comment.id));
    const fileIds = files.flatMap((f) => links.find((l) => l.kind === "file" && l.localId === f.id && !l.synced?.gone)?.erpId ?? []);
    const answer = await run.erp.write<{ id: number; version: string | null }>(
      "POST",
      `/tasks/${card.erpId}/comments`,
      { ...(await worded(run, comment, author)), ...(fileIds.length > 0 && { file_ids: fileIds }), external_id: comment.id },
      author,
    );
    if (!answer.ok && refusedForGood(answer)) {
      await leaveOut(run, card, task, comment.id, `a comment. ${answer.message}`);
      continue;
    }
    const made = madeId(answer);
    if (!made) continue;
    await addLink(run.db, card, "comment", comment.id, made.id, made.version, { mine: true, ours: words, card: card.erpId }, run.now);
    run.sent++;
  }
  // Deleting one here can remove it altogether, leaving only the note that we sent it.
  const here = new Set(rows.map((c) => c.id));
  for (const link of links) {
    const { mine, gone, card: on } = link.synced ?? {};
    if (link.kind !== "comment" || !mine || gone || on !== card.erpId || here.has(link.localId)) continue;
    await removeThere(run, link, `/tasks/${card.erpId}/comments/${link.erpId}`);
  }
}

/** Files first, so that a comment can show the ones it came with. */
export async function sendTalk(run: Sending, card: LinkRow, task: Task, links: LinkRow[]) {
  await sendFiles(run, card, task, links);
  await sendComments(run, card, task, links);
}
