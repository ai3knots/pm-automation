// Files on cards, for the staff side only: the project agent and the chat may open them. They
// are never put on the client's own list (client_files), which is what June reads on a call.
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";

import type { Db } from "../../db/client";
import { attachments, clientFiles, projects, tasks } from "../../db/schema";
import { redactText } from "../../lib/screen";
import type { ReadableFile } from "./inspect";

/** Whose files may be opened: a client's, on one book or on any of theirs. */
export type FileScope = { clientId: string; projectId?: string | null };

const onCards = (scope: FileScope) =>
  and(
    isNull(attachments.removedAt),
    eq(projects.clientId, scope.clientId),
    scope.projectId ? eq(projects.id, scope.projectId) : undefined,
  );

const shown = (row: { file: typeof attachments.$inferSelect; card: string; projectId: string }) => ({
  fileId: row.file.id,
  projectId: row.projectId,
  cardId: row.file.taskId,
  card: redactText(row.card).text,
  name: redactText(row.file.name).text,
  addedAt: row.file.createdAt.toISOString(),
  sentToClient: row.file.sentToClientAt !== null,
  ...(row.file.clientFileId ? { clientsOwnFile: true } : {}),
});

/** The files on cards, newest first. */
export async function listCardFiles(db: Db, scope: FileScope, taskId?: string) {
  const rows = await db
    .select({ file: attachments, card: tasks.title, projectId: tasks.projectId })
    .from(attachments)
    .innerJoin(tasks, eq(attachments.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(and(onCards(scope), taskId ? eq(tasks.id, taskId) : undefined))
    .orderBy(desc(attachments.createdAt))
    .limit(40);
  return rows.map(shown);
}

/** Files by their ids, whether the client sent them or they are on a card. Any of another client's are left out. */
export async function openableFiles(db: Db, scope: FileScope, ids: string[]) {
  const [sent, cards] = await Promise.all([
    db
      .select()
      .from(clientFiles)
      .where(
        and(
          inArray(clientFiles.id, ids),
          eq(clientFiles.clientId, scope.clientId),
          scope.projectId ? or(eq(clientFiles.projectId, scope.projectId), isNull(clientFiles.projectId)) : undefined,
        ),
      ),
    db
      .select({ file: attachments, projectId: tasks.projectId })
      .from(attachments)
      .innerJoin(tasks, eq(attachments.taskId, tasks.id))
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(onCards(scope), inArray(attachments.id, ids))),
  ]);
  return new Map<string, { file: ReadableFile; projectId: string | null }>([
    ...sent.map((f) => [f.id, { file: f, projectId: f.projectId }] as const),
    ...cards.map((c) => [c.file.id, { file: c.file, projectId: c.projectId }] as const),
  ]);
}
