// Every file a client has sent us, wherever it came in: attached to an email, uploaded
// on a Google Form, or a version of our own work that was sent to them. June lists and
// reads them from here. Files are kept outside the public folder under random names
// (see attachment-store.ts); Drive files are fetched the first time they are read.
import { createHash } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clientFiles } from "../../db/schema";
import type { FileSource } from "../../lib/june";
import { storeFile } from "../attachment-store";

type Env = Record<string, string | undefined>;

export type ClientFileRow = typeof clientFiles.$inferSelect;

/** The largest file kept or read, in bytes. */
export const maxFileBytes = (env: Env = process.env) =>
  Math.max(1, Number(env.JUNE_FILE_MAX_MB) || 50) * 1024 * 1024;

type Kept = {
  clientId: string;
  projectId: string | null;
  source: FileSource;
  sourceRef: string;
  name: string;
  contentType: string;
  receivedAt: Date;
};

/** Stores a file we were sent and lists it. Returns null if it is too big, or already listed. */
export async function keepFile(db: Db, file: Kept & { bytes: Uint8Array }, env: Env = process.env) {
  if (file.bytes.length > maxFileBytes(env)) return null;
  const { bytes, ...listed } = file;
  const [already] = await db
    .select({ id: clientFiles.id })
    .from(clientFiles)
    .where(and(eq(clientFiles.source, listed.source), eq(clientFiles.sourceRef, listed.sourceRef), eq(clientFiles.name, listed.name)));
  if (already) return null;
  const storageName = await storeFile(bytes);
  const [row] = await db
    .insert(clientFiles)
    .values({
      ...listed,
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      storageName,
    })
    .returning();
  return row;
}

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  txt: "text/plain",
  md: "text/markdown",
  rtf: "application/rtf",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  heic: "image/heic",
};

/** A file's type from its name, for files whose type we are not told. */
export const guessContentType = (name: string) =>
  TYPES[name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ""] ?? "application/octet-stream";

/** Lists a file that is still in Google Drive. Its bytes are fetched when it is first read. */
export async function listDriveFile(db: Db, file: Kept & { driveFileId: string }) {
  const [row] = await db
    .insert(clientFiles)
    .values(file)
    .onConflictDoNothing({ target: [clientFiles.source, clientFiles.sourceRef, clientFiles.name] })
    .returning();
  return row ?? null;
}

/**
 * One row for each file, newest first: the same file (the same bytes) sent again for the same
 * book is listed once, as its latest copy, so June and the AI do not see or read it twice.
 */
export function oncePerFile<T extends Pick<ClientFileRow, "sha256" | "projectId">>(rows: T[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!row.sha256) return true;
    const key = `${row.projectId ?? ""}:${row.sha256}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function filesOfClient(db: Db, clientId: string, { limit = 40 }: { limit?: number } = {}) {
  const rows = await db
    .select()
    .from(clientFiles)
    .where(eq(clientFiles.clientId, clientId))
    .orderBy(desc(clientFiles.receivedAt))
    .limit(limit * 2);
  return oncePerFile(rows).slice(0, limit);
}

export async function fileOfClient(db: Db, clientId: string, fileId: string) {
  const [row] = await db
    .select()
    .from(clientFiles)
    .where(and(eq(clientFiles.id, fileId), eq(clientFiles.clientId, clientId)));
  return row ?? null;
}
