// Our own work that was sent to the client: each card attachment marked as sent to
// the client is listed among the client's files, so June can talk about "the cover we
// sent you on the 10th" and compare it with what they sent back. Drafts, unmarked
// card files and comment files never reach June.
import { and, asc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { attachments, clientFiles, projects, tasks } from "../../db/schema";
import { readStoredFile } from "../attachment-store";
import { guessContentType, keepFile, maxFileBytes } from "./registry";

type Env = Record<string, string | undefined>;

const DAY = 86_400_000;
/** Older sends are left alone: a call is about what is happening now. */
const LOOK_BACK_DAYS = 120;

const extensionOf = (name: string) => name.match(/\.[a-z0-9]{2,5}$/i)?.[0].toLowerCase() ?? "";

export type SentVersionOptions = {
  env?: Env;
  now?: Date;
  /** At most this many indexed in one go. */
  limit?: number;
};

/** Lists card attachments marked sent to clients that are not listed yet. Returns how many were added. */
export async function registerSentVersions(db: Db, options: SentVersionOptions = {}) {
  const { env = process.env, now = new Date(), limit = 5 } = options;
  const sent = await db
    .select({
      attachmentId: attachments.id,
      name: attachments.name,
      contentType: attachments.contentType,
      sizeBytes: attachments.sizeBytes,
      storageName: attachments.storageName,
      sentAt: attachments.sentToClientAt,
      title: tasks.title,
      projectId: projects.id,
      clientId: projects.clientId,
    })
    .from(attachments)
    .innerJoin(tasks, eq(tasks.id, attachments.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        isNotNull(attachments.sentToClientAt),
        isNull(attachments.removedAt),
        isNull(attachments.commentId),
        isNotNull(tasks.clientType),
        gte(attachments.sentToClientAt, new Date(now.getTime() - LOOK_BACK_DAYS * DAY)),
      ),
    )
    .orderBy(asc(attachments.sentToClientAt));
  if (sent.length === 0) return 0;

  const listed = await db
    .select({ ref: clientFiles.sourceRef })
    .from(clientFiles)
    .where(and(eq(clientFiles.source, "version"), inArray(clientFiles.sourceRef, sent.map((s) => s.attachmentId))));
  const done = new Set(listed.map((l) => l.ref));

  const maxBytes = maxFileBytes(env);
  let added = 0;
  for (const item of sent) {
    if (added >= limit) break;
    if (done.has(item.attachmentId)) continue;
    if (item.sizeBytes > maxBytes) continue;
    if (guessContentType(item.name) === "application/octet-stream") continue;
    const bytes = await readStoredFile(item.storageName);
    if (!bytes) continue;
    const row = await keepFile(
      db,
      {
        clientId: item.clientId,
        projectId: item.projectId,
        source: "version",
        sourceRef: item.attachmentId,
        name: `${item.title}${extensionOf(item.name)}`,
        contentType: item.contentType,
        receivedAt: item.sentAt!,
        bytes: new Uint8Array(bytes),
      },
      env,
    );
    if (row) added += 1;
  }
  return added;
}
