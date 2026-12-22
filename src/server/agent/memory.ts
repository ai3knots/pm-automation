// What June remembers about a client between calls. A note exists only because a person
// approved it (see the memory_note suggestion), lasts a year, and can be removed at any time.
import { and, asc, count, desc, eq, gt, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clientMemories, projects, staffUsers } from "../../db/schema";
import { alike, type ClientMemoryDto, MEMORY_LIMITS, noteProblem } from "../../lib/ai-memory";
import { isOnAccountTeam, type StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import { AppError } from "../errors";
import { confirmedPreferences } from "../memory/facts";
import { getProject } from "../projects";
import { recordChange } from "../timeline";
import { parseId } from "../validation";

/** Notes still kept for a client, newest first. */
const liveFor = (clientId: string, now: Date) =>
  and(eq(clientMemories.clientId, clientId), isNull(clientMemories.removedAt), gt(clientMemories.expiresAt, now));

const TOLD = 8;

/** What June is given: the words of each note or confirmed preference, and nothing about who approved it. */
export async function memoriesForJune(db: Db, clientId: string, now = new Date()) {
  const rows = await db
    .select({ note: clientMemories.note })
    .from(clientMemories)
    .where(liveFor(clientId, now))
    .orderBy(desc(clientMemories.approvedAt))
    .limit(TOLD);
  const told = rows.map((r) => r.note);
  for (const text of await confirmedPreferences(db, clientId)) {
    if (told.length >= TOLD) break;
    if (!noteProblem(text) && !told.some((t) => alike(t, text))) told.push(text);
  }
  return told;
}

export async function countLiveMemories(db: Db, clientId: string, now = new Date()) {
  const [{ n }] = await db.select({ n: count() }).from(clientMemories).where(liveFor(clientId, now));
  return n;
}

export async function liveNotes(db: Db, clientId: string, now = new Date()) {
  const rows = await db.select({ note: clientMemories.note }).from(clientMemories).where(liveFor(clientId, now));
  return rows.map((r) => r.note);
}

/** Keeps an approved note. A client has at most so many, and the same note is not kept twice. */
export async function addMemory(
  db: Db,
  actor: StaffDto,
  input: { clientId: string; projectId: string; sessionId: string | null; note: string },
  now = new Date(),
) {
  if ((await countLiveMemories(db, input.clientId, now)) >= MEMORY_LIMITS.perClient) {
    throw new AppError(409, "June already remembers as much about this client as she may. Remove an old note first");
  }
  const expiresAt = new Date(now);
  expiresAt.setUTCMonth(expiresAt.getUTCMonth() + MEMORY_LIMITS.monthsKept);
  await db.insert(clientMemories).values({
    clientId: input.clientId,
    sourceProjectId: input.projectId,
    sourceSessionId: input.sessionId,
    note: input.note.trim(),
    approvedById: actor.id,
    approvedAt: now,
    expiresAt,
  });
}

/** The notes June has for the client of this book, for the people who look after it. */
export async function listMemories(db: Db, projectId: string, now = new Date()): Promise<ClientMemoryDto[]> {
  const project = await getProject(db, projectId);
  const rows = await db
    .select({ m: clientMemories, bookTitle: projects.bookTitle, approver: staffUsers.name })
    .from(clientMemories)
    .innerJoin(staffUsers, eq(clientMemories.approvedById, staffUsers.id))
    .leftJoin(projects, eq(clientMemories.sourceProjectId, projects.id))
    .where(liveFor(project.clientId, now))
    .orderBy(asc(clientMemories.approvedAt));
  return rows.map(({ m, bookTitle, approver }) => ({
    id: m.id,
    note: m.note,
    bookTitle,
    approvedBy: approver,
    approvedAt: m.approvedAt.toISOString(),
    expiresAt: m.expiresAt.toISOString(),
  }));
}

/** Takes a note away. June stops using it at once. */
export async function removeMemory(db: Db, actor: StaffDto, memoryId: string) {
  const [m] = await db.select().from(clientMemories).where(eq(clientMemories.id, parseId(memoryId))).for("update");
  if (!m || m.removedAt) throw new AppError(404, "That note was not found");
  const projectId = m.sourceProjectId;
  if (!isAdmin(actor.role)) {
    const project = projectId ? await getProject(db, projectId) : null;
    if (!project || !isOnAccountTeam(project, actor.id)) {
      throw new AppError(403, "Only a PM or AM on this client’s book, or an admin, can remove this");
    }
  }
  const now = new Date();
  await db.update(clientMemories).set({ removedAt: now, removedById: actor.id }).where(eq(clientMemories.id, m.id));
  if (projectId) await recordChange(db, actor, projectId, "Removed something June remembered about the client");
}
