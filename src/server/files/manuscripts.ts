// The manuscript a client uploads on a Google Form, put on the card where the work on it
// starts. Whoever does that work then has it on their card, and in the ERP, where our list
// of the client's files is not seen.
import { and, asc, eq, inArray, isNull, ne, notExists, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { attachments, clientFiles, clients, formResponses, tasks } from "../../db/schema";
import { cleanFileName, extensionOf, FILE_TYPES, fileRefusal } from "../../lib/attachments";
import type { BriefType } from "../../lib/intake";
import type { AgentServices } from "../agent/services";
import { removeStoredFile, storeFile } from "../attachment-store";
import { bytesOf } from "./inspect";

/** The forms that ask for the manuscript. What comes with the cover form is for the cover. */
const FORMS: BriefType[] = ["editing_proofreading", "formatting_publishing"];
const DOCUMENTS = ["docx", "doc", "odt", "rtf", "txt", "pdf", "epub"];
/** The work that begins with the client's manuscript, first to last. */
const STARTS = ["editorial_review", "proofreading", "formatting"] as const;

const RETRY_AFTER_MS = 10 * 60_000;
/** Files that could not be fetched, and when to try them again. */
const waiting = new Map<string, number>();

/** The first piece of work on the text that this book has, or null if there is none or it is done. */
async function startingCard(db: Db, projectId: string) {
  const cards = await db
    .select({ id: tasks.id, type: tasks.clientType, stage: tasks.stage })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        inArray(tasks.clientType, [...STARTS]),
        isNull(tasks.archivedAt),
        ne(tasks.stage, "cancelled"),
      ),
    )
    .orderBy(asc(tasks.createdAt));
  const first = STARTS.map((type) => cards.find((c) => c.type === type)).find((c) => c !== undefined);
  // Later work uses our edited version, so the client's original no longer belongs on a card.
  return first && !["completed", "published"].includes(first.stage) ? first : null;
}

/** Puts manuscripts that came in on a form on their cards, once each. */
export async function placeManuscripts(db: Db, services: Pick<AgentServices, "env" | "forms">, now = new Date()) {
  const rows = await db
    .select({ file: clientFiles, client: clients.name })
    .from(clientFiles)
    .innerJoin(formResponses, eq(sql`${formResponses.id}::text`, clientFiles.sourceRef))
    .innerJoin(clients, eq(clientFiles.clientId, clients.id))
    .where(
      and(
        eq(clientFiles.source, "form"),
        inArray(formResponses.form, FORMS),
        notExists(db.select({ id: attachments.id }).from(attachments).where(eq(attachments.clientFileId, clientFiles.id))),
      ),
    )
    .orderBy(asc(clientFiles.receivedAt), asc(clientFiles.id));
  let placed = 0;
  let failed = 0;
  for (const { file, client } of rows) {
    if (!file.projectId || !DOCUMENTS.includes(extensionOf(file.name))) continue;
    if ((waiting.get(file.id) ?? 0) > now.getTime()) continue;
    const card = await startingCard(db, file.projectId);
    if (!card) continue;
    // Removed ones count: a person took it off, so it stays off.
    const onCard = await db
      .select({ from: attachments.clientFileId, sha256: clientFiles.sha256, at: attachments.createdAt })
      .from(attachments)
      .leftJoin(clientFiles, eq(attachments.clientFileId, clientFiles.id))
      .where(eq(attachments.taskId, card.id));
    // The team has put up work since it came, so they have it already.
    if (onCard.some((a) => a.from === null && a.at > file.receivedAt)) continue;
    // Clients often send one manuscript on both forms.
    const have = (sha256: string | null) => sha256 !== null && onCard.some((a) => a.sha256 === sha256);
    if (have(file.sha256)) continue;

    let storageName: string | null = null;
    try {
      const bytes = await bytesOf(db, file, services);
      const [{ sha256 }] = await db.select({ sha256: clientFiles.sha256 }).from(clientFiles).where(eq(clientFiles.id, file.id));
      if (have(sha256)) continue;
      const refusal = fileRefusal(file.name, bytes.length);
      if (refusal) throw new Error(refusal);
      const name = cleanFileName(file.name);
      // A copy of its own, so that removing it from the card keeps what the client sent.
      storageName = await storeFile(bytes);
      await db.insert(attachments).values({
        taskId: card.id,
        clientFileId: file.id,
        externalUploader: `${client} (client)`,
        name,
        contentType: FILE_TYPES[extensionOf(name)],
        sizeBytes: bytes.length,
        storageName,
        createdAt: now,
      });
      waiting.delete(file.id);
      placed++;
    } catch {
      if (storageName) await removeStoredFile(storageName);
      waiting.set(file.id, now.getTime() + RETRY_AFTER_MS);
      failed++;
    }
  }
  return { placed, failed };
}
