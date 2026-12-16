// The files a client sent us, on email or a Google Form, as the account team sees them on
// the book's page. Read only: they are the client's, and June reads them from the registry.
import { and, desc, eq, isNull, ne, or } from "drizzle-orm";

import type { Db } from "../db/client";
import { clientFiles, projects } from "../db/schema";
import type { ProjectClientFileDto } from "../lib/account-work";
import { readStoredFile } from "./attachment-store";
import { AppError } from "./errors";
import { parseId } from "./validation";

const FILES_SHOWN = 50;

/** This book's files, and the client's files that were not placed on any one book. */
async function sentFor(db: Db, projectId: string) {
  const id = parseId(projectId);
  const [book] = await db
    .select({ clientId: projects.clientId })
    .from(projects)
    .where(eq(projects.id, id));
  if (!book) throw new AppError(404, "Project not found");
  return and(
    or(
      eq(clientFiles.projectId, id),
      and(eq(clientFiles.clientId, book.clientId), isNull(clientFiles.projectId)),
    ),
    // Versions of our own work that went to the client are not theirs.
    ne(clientFiles.source, "version"),
  );
}

export async function listProjectClientFiles(db: Db, projectId: string): Promise<ProjectClientFileDto[]> {
  const rows = await db
    .select()
    .from(clientFiles)
    .where(await sentFor(db, projectId))
    .orderBy(desc(clientFiles.receivedAt))
    .limit(FILES_SHOWN);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    source: row.source as ProjectClientFileDto["source"],
    receivedAt: row.receivedAt.toISOString(),
    sizeBytes: row.sizeBytes,
    stored: row.storageName !== null,
  }));
}

export async function openProjectClientFile(db: Db, projectId: string, fileId: string) {
  const [file] = await db
    .select()
    .from(clientFiles)
    .where(and(eq(clientFiles.id, parseId(fileId)), await sentFor(db, projectId)));
  if (!file) throw new AppError(404, "File not found");
  if (!file.storageName) {
    throw new AppError(404, "That file is still in Google Drive. Open it from the form response");
  }
  const bytes = await readStoredFile(file.storageName);
  if (!bytes) throw new AppError(404, "That file is missing from storage");
  return { name: file.name, contentType: file.contentType, bytes };
}
