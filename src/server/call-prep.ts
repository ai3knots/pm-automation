// What a person writes out for the voice agent about one book: which plan lines
// it may say, worries to raise gently, whether the client's date is tight, and
// what the client has already told us. Staff only; the agent gets it through
// src/server/agent/context.ts.
import { and, asc, eq, ne } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  agentSessions,
  callPreps,
  discoveryNotes,
  projectPlans,
  projects,
  staffUsers,
} from "../db/schema";
import { FLOW_LABELS } from "../lib/agent";
import type { CallPrepDto } from "../lib/call-prep";
import type { StaffDto } from "../lib/domain";
import { isAdmin, managesAccounts } from "../lib/roles";
import { SCREEN_REASON_LABELS, screenText } from "../lib/screen";
import { AppError } from "./errors";
import { canReview } from "../lib/client-task";
import { recordChange, requireProject } from "./timeline";
import { callPrepUpdate, discoveryAdd, parse, parseId } from "./validation";

function refuseIfUnsafe(line: string) {
  const reasons = screenText(line);
  if (reasons.length === 0) return;
  const found = reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ");
  throw new AppError(400, `"${line}" cannot be given to a voice agent: it reads like ${found}`);
}

/** The lines of this project's current purchases. */
async function boughtLines(db: Db, projectId: string) {
  const plans = await db
    .select({ inclusions: projectPlans.inclusions })
    .from(projectPlans)
    .where(and(eq(projectPlans.projectId, projectId), ne(projectPlans.status, "cancelled")))
    .orderBy(asc(projectPlans.createdAt));
  return [...new Set(plans.flatMap((p) => p.inclusions))];
}

async function pmOf(db: Db, projectId: string) {
  const [project] = await db
    .select({ pmId: projects.pmId })
    .from(projects)
    .where(eq(projects.id, projectId));
  return project.pmId;
}

export async function getCallPrep(db: Db, actor: StaffDto, projectId: string): Promise<CallPrepDto> {
  const id = await requireProject(db, projectId);
  const [prep] = await db.select().from(callPreps).where(eq(callPreps.projectId, id));
  const bought = await boughtLines(db, id);
  const notes = await db
    .select({ note: discoveryNotes, staff: staffUsers.name, flow: agentSessions.flow })
    .from(discoveryNotes)
    .leftJoin(staffUsers, eq(discoveryNotes.recordedById, staffUsers.id))
    .leftJoin(agentSessions, eq(discoveryNotes.sessionId, agentSessions.id))
    .where(eq(discoveryNotes.projectId, id))
    .orderBy(asc(discoveryNotes.sequence));
  return {
    projectId: id,
    packageLines: bought,
    clearedLines: bought.filter((line) => prep?.packageLines.includes(line)),
    concernLines: prep?.concernLines ?? [],
    expectationLines: prep?.expectationLines ?? [],
    tightDeadline: prep?.tightDeadline ?? false,
    notes: notes.map(({ note, staff, flow }) => ({
      id: note.id,
      kind: note.kind,
      topic: note.topic,
      text: note.text,
      who: flow ? `Voice agent, ${FLOW_LABELS[flow].toLowerCase()}` : (staff ?? "Staff"),
      createdAt: note.createdAt.toISOString(),
    })),
    canEdit: canReview(actor, await pmOf(db, id)),
    canAddNotes: isAdmin(actor.role) || managesAccounts(actor.role),
  };
}

export async function saveCallPrep(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(callPrepUpdate, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    if (!canReview(actor, await pmOf(tx, id))) {
      throw new AppError(403, "Only the project's PM or an admin can prepare calls");
    }
    const bought = await boughtLines(tx, id);
    for (const line of values.packageLines) {
      if (!bought.includes(line)) {
        throw new AppError(409, "The plans have changed. Reload and check the lines again");
      }
    }
    [...values.packageLines, ...values.concernLines, ...values.expectationLines].forEach(refuseIfUnsafe);
    const next = { ...values, updatedById: actor.id, updatedAt: new Date() };
    await tx
      .insert(callPreps)
      .values({ ...next, projectId: id })
      .onConflictDoUpdate({ target: callPreps.projectId, set: next });
    // Counted rather than quoted: the wording stays where it can be corrected.
    await recordChange(
      tx,
      actor,
      id,
      `Call preparation saved for a voice agent: plan lines ${values.packageLines.length}, worries ${values.concernLines.length}, hopes ${values.expectationLines.length}${values.tightDeadline ? ", date marked tight" : ""}`,
    );
    return getCallPrep(tx, actor, id);
  });
}

export async function addDiscoveryNote(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(discoveryAdd, input);
  refuseIfUnsafe(values.text);
  const id = await requireProject(db, projectId);
  await db.insert(discoveryNotes).values({ ...values, projectId: id, recordedById: actor.id });
  return getCallPrep(db, actor, id);
}

export async function removeDiscoveryNote(db: Db, actor: StaffDto, projectId: string, noteId: string) {
  const id = await requireProject(db, projectId);
  const removed = await db
    .delete(discoveryNotes)
    .where(and(eq(discoveryNotes.id, parseId(noteId)), eq(discoveryNotes.projectId, id)))
    .returning({ id: discoveryNotes.id });
  if (removed.length === 0) throw new AppError(404, "Not found");
  return getCallPrep(db, actor, id);
}
