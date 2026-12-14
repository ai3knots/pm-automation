// Our own work that was sent to the client: each version marked "sent to the client"
// is fetched once and listed among the client's files, so June can talk about "the
// cover we sent you on the 10th" and compare it with what they sent back. The file is
// the version's link, or, when it has none, the file attached to the card while that
// version was being made (see versionAttachment). Only versions that went to the
// client: drafts, other card files and comment files never do.
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";

import type { Db } from "../../db/client";
import { attachments, clientFiles, projects, tasks, taskVersions, versionEvents } from "../../db/schema";
import { readStoredFile } from "../attachment-store";
import type { FormSource } from "../forms/google";
import { guessContentType, keepFile, listDriveFile, maxFileBytes } from "./registry";

type Env = Record<string, string | undefined>;

const DAY = 86_400_000;
/** Older sends are left alone: a call is about what is happening now. */
const LOOK_BACK_DAYS = 120;

/** The file's ID in a Google Drive or Docs link, or null. */
export function driveIdIn(link: string) {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (!/(^|\.)(drive|docs)\.google\.com$/.test(url.hostname)) return null;
  return url.pathname.match(/\/d\/([\w-]{10,})/)?.[1] ?? url.searchParams.get("id")?.match(/^[\w-]{10,}$/)?.[0] ?? null;
}

/** A plain https link straight to a file we know how to read, or null. */
export function directFileIn(link: string) {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
  return guessContentType(name) === "application/octet-stream" ? null : { url: url.toString(), name };
}

const extensionOf = (name: string) => name.match(/\.[a-z0-9]{2,5}$/i)?.[0].toLowerCase() ?? "";

/**
 * For a version sent without a link: the latest readable file attached to the card
 * itself (not to a comment) between the version being started and being sent. An
 * earlier version's file is older than this version, so it is never sent again.
 */
async function versionAttachment(
  db: Db,
  version: { taskId: string; startedAt: Date; sentAt: Date },
  maxBytes: number,
) {
  const files = await db
    .select({ name: attachments.name, contentType: attachments.contentType, storageName: attachments.storageName })
    .from(attachments)
    .where(
      and(
        eq(attachments.taskId, version.taskId),
        isNull(attachments.commentId),
        isNull(attachments.removedAt),
        gte(attachments.createdAt, version.startedAt),
        lte(attachments.createdAt, version.sentAt),
        lte(attachments.sizeBytes, maxBytes),
      ),
    )
    .orderBy(desc(attachments.createdAt));
  for (const file of files) {
    if (guessContentType(file.name) === "application/octet-stream") continue;
    const bytes = await readStoredFile(file.storageName);
    if (bytes) return { name: file.name, contentType: file.contentType, bytes: new Uint8Array(bytes) };
  }
  return null;
}

async function fetchDirect(link: string, maxBytes: number, fetcher: typeof fetch) {
  const response = await fetcher(link, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`The link answered ${response.status}`);
  const type = response.headers.get("content-type") ?? "";
  if (type.startsWith("text/html")) throw new Error("The link leads to a web page, not a file");
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) throw new Error("The file is too large");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > maxBytes) throw new Error("The file is too large");
  return bytes;
}

export type SentVersionOptions = {
  forms: FormSource | null;
  env?: Env;
  now?: Date;
  fetcher?: typeof fetch;
  /** At most this many fetched in one go. */
  limit?: number;
  /** Links already tried and found unreadable, so they are not fetched every minute. */
  skip?: Set<string>;
};

/** Lists versions sent to clients that are not listed yet. Returns how many were added. */
export async function registerSentVersions(db: Db, options: SentVersionOptions) {
  const { forms, env = process.env, now = new Date(), fetcher = fetch, limit = 5, skip } = options;
  const sent = await db
    .select({
      versionId: taskVersions.id,
      number: taskVersions.number,
      fileUrl: taskVersions.fileUrl,
      startedAt: taskVersions.createdAt,
      taskId: tasks.id,
      title: tasks.title,
      projectId: projects.id,
      clientId: projects.clientId,
      sentAt: versionEvents.createdAt,
    })
    .from(versionEvents)
    .innerJoin(taskVersions, eq(taskVersions.id, versionEvents.versionId))
    .innerJoin(tasks, eq(tasks.id, taskVersions.taskId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(versionEvents.kind, "sent_to_client"),
        gte(versionEvents.createdAt, new Date(now.getTime() - LOOK_BACK_DAYS * DAY)),
      ),
    )
    .orderBy(asc(versionEvents.createdAt));
  // Sent twice is still one file, dated when it first went.
  const firsts = [...new Map(sent.reverse().map((s) => [s.versionId, s])).values()].reverse();
  if (firsts.length === 0) return 0;
  const listed = await db
    .select({ ref: clientFiles.sourceRef })
    .from(clientFiles)
    .where(and(eq(clientFiles.source, "version"), inArray(clientFiles.sourceRef, firsts.map((s) => s.versionId))));
  const done = new Set(listed.map((l) => l.ref));

  const maxBytes = maxFileBytes(env);
  let added = 0;
  for (const version of firsts) {
    if (added >= limit) break;
    const link = version.fileUrl ?? `attachment:${version.versionId}`;
    if (done.has(version.versionId) || skip?.has(link)) continue;
    const base = `${version.title}, version ${version.number}`;
    const listing = {
      clientId: version.clientId,
      projectId: version.projectId,
      source: "version" as const,
      sourceRef: version.versionId,
      receivedAt: version.sentAt,
    };

    if (!version.fileUrl) {
      const file = await versionAttachment(db, version, maxBytes);
      if (!file) {
        // Nothing was attached while it was being made, and nothing attached later counts.
        skip?.add(link);
        continue;
      }
      const row = await keepFile(db, { ...listing, name: `${base}${extensionOf(file.name)}`, contentType: file.contentType, bytes: file.bytes }, env);
      if (row) added += 1;
      continue;
    }

    const driveId = driveIdIn(link);
    if (driveId) {
      try {
        if (!forms?.download) throw new Error("Google Drive is not set up");
        const file = await forms.download(driveId, maxBytes);
        const name = `${base}${extensionOf(file.name)}`;
        const row = await keepFile(db, { ...listing, name, contentType: file.mimeType, bytes: file.bytes }, env);
        if (row) added += 1;
      } catch (error) {
        // Listed anyway, with what went wrong: June can say it was sent but she can't open it,
        // and reading it on a call tries Drive again.
        await listDriveFile(db, { ...listing, name: base, contentType: "application/octet-stream", driveFileId: driveId });
        await db
          .update(clientFiles)
          .set({ error: (error as Error).message.slice(0, 300), updatedAt: now })
          .where(and(eq(clientFiles.source, "version"), eq(clientFiles.sourceRef, version.versionId)));
        added += 1;
      }
      continue;
    }

    const direct = directFileIn(link);
    if (!direct) {
      skip?.add(link);
      continue;
    }
    try {
      const bytes = await fetchDirect(direct.url, maxBytes, fetcher);
      const name = `${base}${extensionOf(direct.name)}`;
      const row = await keepFile(db, { ...listing, name, contentType: guessContentType(direct.name), bytes }, env);
      if (row) added += 1;
    } catch {
      skip?.add(link);
    }
  }
  return added;
}
