// The files a client sent us, on email or a Google Form, as the account team sees them on
// the book's page, plus the unified read-only project files view (client_files + readable attachments).
import { and, desc, eq, isNull, ne, or } from "drizzle-orm";

import type { Db } from "../db/client";
import { attachments, clientFiles, projects, tasks } from "../db/schema";
import type { ProjectClientFileDto } from "../lib/account-work";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { ensureActor } from "./access";
import { readStoredFile } from "./attachment-store";
import { AppError } from "./errors";
import { requireProjectView } from "./project-access";
import { readableBy } from "./tasks";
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

export type ProjectFileDto = {
  id: string;
  kind: "client_file" | "attachment";
  name: string;
  contentType: string;
  sizeBytes: number | null;
  createdAt: string;
  taskId: string | null;
  taskTitle: string | null;
  source: string | null;
  sentToClient: boolean;
  stored: boolean;
};

/**
 * Unified read-only view of files on a project.
 * Enforces strict role firewall: `client_files` (with `source != 'version'` to dedupe)
 * are only included for actors with `client_comms.read`; task `attachments` are
 * filtered to cards the actor can read via `readableBy`.
 */
export async function listProjectFiles(
  db: Db,
  actorOrDto: Actor | StaffDto,
  projectId: string,
): Promise<ProjectFileDto[]> {
  const actor = await ensureActor(db, actorOrDto);
  const id = await requireProjectView(db, actor, projectId);

  const taskWhere = await readableBy(db, actor);
  const attachmentRows = await db
    .select({
      id: attachments.id,
      name: attachments.name,
      contentType: attachments.contentType,
      sizeBytes: attachments.sizeBytes,
      createdAt: attachments.createdAt,
      taskId: attachments.taskId,
      taskTitle: tasks.title,
      sentToClientAt: attachments.sentToClientAt,
      clientFileId: attachments.clientFileId,
    })
    .from(attachments)
    .innerJoin(tasks, eq(attachments.taskId, tasks.id))
    .where(
      and(
        eq(tasks.projectId, id),
        isNull(tasks.archivedAt),
        isNull(attachments.removedAt),
        taskWhere,
      ),
    )
    .orderBy(desc(attachments.createdAt));

  const items: ProjectFileDto[] = [];
  const onCards = new Set(attachmentRows.flatMap((r) => r.clientFileId ?? []));

  if (can(actor, "client_comms.read")) {
    const clientRows = await db
      .select({
        id: clientFiles.id,
        name: clientFiles.name,
        contentType: clientFiles.contentType,
        sizeBytes: clientFiles.sizeBytes,
        source: clientFiles.source,
        receivedAt: clientFiles.receivedAt,
        storageName: clientFiles.storageName,
        sha256: clientFiles.sha256,
      })
      .from(clientFiles)
      .where(and(eq(clientFiles.projectId, id), ne(clientFiles.source, "version")))
      .orderBy(desc(clientFiles.receivedAt));

    // One put on a card is listed there, and so are its copies sent on another form.
    const placed = new Set(clientRows.filter((r) => onCards.has(r.id)).map((r) => r.sha256));
    for (const row of clientRows) {
      if (onCards.has(row.id) || (row.sha256 && placed.has(row.sha256))) continue;
      items.push({
        id: row.id,
        kind: "client_file",
        name: row.name,
        contentType: row.contentType,
        sizeBytes: row.sizeBytes,
        createdAt: row.receivedAt.toISOString(),
        taskId: null,
        taskTitle: null,
        source: row.source,
        sentToClient: false,
        stored: row.storageName !== null,
      });
    }
  }

  for (const row of attachmentRows) {
    items.push({
      id: row.id,
      kind: "attachment",
      name: row.name,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt.toISOString(),
      taskId: row.taskId,
      taskTitle: row.taskTitle,
      source: row.clientFileId ? "form" : null,
      sentToClient: row.sentToClientAt !== null,
      stored: true,
    });
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
