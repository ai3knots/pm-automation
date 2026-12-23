// The AI's switches and its record of what it did. The switches are the admin's: the AI
// itself can neither change them nor see them as anything but a fact.
import { desc, eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import {
  aiActions,
  aiHandsOff,
  aiPolicies,
  aiSettings,
  projects,
  scheduledCalls,
  staffUsers,
} from "../../db/schema";
import { CANCELLED_BY, type ScheduledCallDto } from "../../lib/ai-calls";
import {
  type AiActionDto,
  type AiDecision,
  AUTOPILOT_KINDS,
  AUTOPILOT_LABELS,
  AUTOPILOT_MODES,
  type AutopilotDto,
  type AutopilotKind,
  type AutopilotMode,
  DEFAULT_AUTOPILOT_MODE,
} from "../../lib/ai-autopilot";
import type { StaffDto } from "../../lib/domain";
import { isAdmin } from "../../lib/roles";
import { answersForClient } from "../account-team";
import { AppError } from "../errors";
import { callChange, parse, parseId } from "../validation";
import { dateIn } from "../../lib/dates";
import { businessTimeZone } from "../time-zone";
import { buildDigest, shiftDay } from "./digest";
import { aiConfig } from "./provider";

type Env = Record<string, string | undefined>;

const RECENT_SHOWN = 40;

/** AI_AUTONOMY=true on the server. Without it the AI reads and briefs but changes nothing. */
export const autonomyAllowed = (env: Env = process.env) => env.AI_AUTONOMY === "true";

export async function getMaster(db: Db) {
  const [row] = await db
    .select({
      enabled: aiSettings.enabled,
      by: staffUsers.name,
      at: aiSettings.updatedAt,
    })
    .from(aiSettings)
    .innerJoin(staffUsers, eq(aiSettings.updatedById, staffUsers.id));
  return { enabled: row?.enabled ?? false, by: row?.by ?? null, at: row?.at ?? null };
}

export async function getModes(db: Db): Promise<Record<AutopilotKind, AutopilotMode>> {
  const rows = await db.select().from(aiPolicies);
  return Object.fromEntries(
    AUTOPILOT_KINDS.map((kind) => [
      kind,
      rows.find((r) => r.kind === kind)?.mode ?? DEFAULT_AUTOPILOT_MODE,
    ]),
  ) as Record<AutopilotKind, AutopilotMode>;
}

export async function isHandsOff(db: Db, projectId: string) {
  const [row] = await db
    .select({ projectId: aiHandsOff.projectId })
    .from(aiHandsOff)
    .where(eq(aiHandsOff.projectId, projectId));
  return !!row;
}

export type Autonomy = { mode: AutopilotMode; why: string | null };

/**
 * What the AI may do with this kind of action on this book right now. Anything short of a
 * clear "auto" means a person decides, and "off" means it is not done at all.
 */
export async function autonomyFor(
  db: Db,
  kind: AutopilotKind,
  projectId: string,
  env: Env = process.env,
): Promise<Autonomy> {
  if (!aiConfig(env).enabled) return { mode: "off", why: "The AI is switched off on this server (AI_ENABLED)" };
  if (await isHandsOff(db, projectId)) return { mode: "off", why: "This book is marked AI hands off" };
  const mode = (await getModes(db))[kind];
  if (mode === "auto") {
    if (!autonomyAllowed(env)) {
      return { mode: "suggest", why: "Autopilot is not allowed on this server (AI_AUTONOMY)" };
    }
    if (!(await getMaster(db)).enabled) {
      return { mode: "suggest", why: "The autopilot master switch is off" };
    }
  }
  return { mode, why: null };
}

const adminOnly = (actor: StaffDto) => {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can change the AI’s switches");
};

export type LoggedAction = {
  projectId?: string | null;
  kind: string;
  mode: AutopilotMode;
  decision: AiDecision;
  summary: string;
  reason?: string | null;
  payload?: Record<string, unknown>;
  undo?: Record<string, unknown>;
  proposalId?: string | null;
  /** What must never be done twice. A second action with the same key fails as a duplicate. */
  key?: string;
  now?: Date;
};

/** Whether an error is the database refusing a second row with the same unique value. */
export function isDuplicate(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/** Writes down something the AI did, or was stopped from doing. */
export async function logAiAction(db: Db, action: LoggedAction) {
  const [row] = await db
    .insert(aiActions)
    .values({
      projectId: action.projectId ?? null,
      kind: action.kind,
      mode: action.mode,
      decision: action.decision,
      summary: action.summary.slice(0, 500),
      reason: action.reason?.slice(0, 500) ?? null,
      payload: action.payload,
      undo: action.undo,
      proposalId: action.proposalId ?? null,
      idempotencyKey: action.key ?? null,
      ...(action.now ? { createdAt: action.now } : {}),
    })
    .returning({ id: aiActions.id });
  return row.id;
}

const masterInput = z.strictObject({ enabled: z.boolean() });
const modeInput = z.strictObject({ mode: z.enum(AUTOPILOT_MODES) });
const handsOffInput = z.strictObject({ handsOff: z.boolean() });

export async function setMaster(db: Db, actor: StaffDto, input: unknown) {
  adminOnly(actor);
  const { enabled } = parse(masterInput, input);
  await db.transaction(async (tx) => {
    const next = { enabled, updatedById: actor.id, updatedAt: new Date() };
    await tx
      .insert(aiSettings)
      .values({ id: true, ...next })
      .onConflictDoUpdate({ target: aiSettings.id, set: next });
    await logAiAction(tx, {
      kind: "settings",
      mode: enabled ? "auto" : "off",
      decision: "executed",
      summary: `Autopilot master switch turned ${enabled ? "on" : "off"} by ${actor.name}`,
    });
  });
}

export async function setMode(db: Db, actor: StaffDto, kind: string, input: unknown) {
  adminOnly(actor);
  if (!(AUTOPILOT_KINDS as readonly string[]).includes(kind)) throw new AppError(404, "Unknown kind of action");
  const { mode } = parse(modeInput, input);
  await db.transaction(async (tx) => {
    const next = { mode, updatedById: actor.id, updatedAt: new Date() };
    await tx
      .insert(aiPolicies)
      .values({ kind, ...next })
      .onConflictDoUpdate({ target: aiPolicies.kind, set: next });
    await logAiAction(tx, {
      kind: "settings",
      mode,
      decision: "executed",
      summary: `${AUTOPILOT_LABELS[kind as AutopilotKind]} set to ${mode} by ${actor.name}`,
    });
  });
}

export async function setHandsOff(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  adminOnly(actor);
  const id = parseId(projectId);
  const { handsOff } = parse(handsOffInput, input);
  const [project] = await db
    .select({ bookTitle: projects.bookTitle })
    .from(projects)
    .where(eq(projects.id, id));
  if (!project) throw new AppError(404, "Project not found");
  await db.transaction(async (tx) => {
    if (handsOff) {
      await tx
        .insert(aiHandsOff)
        .values({ projectId: id, setById: actor.id })
        .onConflictDoNothing();
    } else {
      await tx.delete(aiHandsOff).where(eq(aiHandsOff.projectId, id));
    }
    await logAiAction(tx, {
      projectId: id,
      kind: "settings",
      mode: handsOff ? "off" : "auto",
      decision: "executed",
      summary: `${project.bookTitle} ${handsOff ? "marked AI hands off" : "handed back to the AI"} by ${actor.name}`,
    });
  });
}

export async function listAiActions(db: Db, limit = RECENT_SHOWN): Promise<AiActionDto[]> {
  const rows = await db
    .select({ action: aiActions, bookTitle: projects.bookTitle })
    .from(aiActions)
    .leftJoin(projects, eq(aiActions.projectId, projects.id))
    .orderBy(desc(aiActions.createdAt))
    .limit(limit);
  return rows.map(({ action, bookTitle }) => ({
    id: action.id,
    createdAt: action.createdAt.toISOString(),
    kind: action.kind,
    projectId: action.projectId,
    bookTitle,
    mode: action.mode,
    decision: action.decision,
    summary: action.summary,
    reason: action.reason,
    undoable: !!action.undo && !action.undoneAt,
    undone: !!action.undoneAt,
  }));
}

export async function getAutopilot(db: Db, env: Env = process.env, now = new Date()): Promise<AutopilotDto> {
  const master = await getMaster(db);
  const modes = await getModes(db);
  const off = new Set((await db.select({ id: aiHandsOff.projectId }).from(aiHandsOff)).map((r) => r.id));
  const active = await db
    .select({ id: projects.id, bookTitle: projects.bookTitle })
    .from(projects)
    .where(eq(projects.state, "active"))
    .orderBy(projects.bookTitle);
  return {
    serverEnabled: autonomyAllowed(env),
    aiEnabled: aiConfig(env).enabled,
    master: master.enabled,
    masterSetBy: master.by,
    masterSetAt: master.at?.toISOString() ?? null,
    kinds: AUTOPILOT_KINDS.map((kind) => ({ kind, mode: modes[kind] })),
    books: active.map((p) => ({ projectId: p.id, bookTitle: p.bookTitle, handsOff: off.has(p.id) })),
    recent: await listAiActions(db),
    calls: await listScheduledCalls(db),
    digest: {
      today: await buildDigest(db, { now, env }),
      yesterday: await buildDigest(db, { now, env, day: shiftDay(dateIn(businessTimeZone(), now), -1) }),
    },
  };
}

const CALLS_SHOWN = 30;

/** Calls that are waiting, held, or that finished lately, newest first. */
export async function listScheduledCalls(db: Db): Promise<ScheduledCallDto[]> {
  const rows = await db
    .select({ call: scheduledCalls, bookTitle: projects.bookTitle })
    .from(scheduledCalls)
    .innerJoin(projects, eq(scheduledCalls.projectId, projects.id))
    .orderBy(desc(scheduledCalls.createdAt))
    .limit(CALLS_SHOWN);
  return rows.map(({ call, bookTitle }) => ({
    id: call.id,
    projectId: call.projectId,
    bookTitle,
    flow: call.flow,
    state: call.state,
    earliestAt: call.earliestAt.toISOString(),
    latestAt: call.latestAt.toISOString(),
    reason: call.reason,
    attempt: call.attempt,
    approved: !!call.approvedById,
  }));
}

/**
 * A decision on a queued or held call, by the book's PM or AM or an admin. Releasing a held
 * call means a person said yes: it still has to be inside call hours and, since it is approved,
 * the number must be allowed.
 */
export async function changeScheduledCall(db: Db, actor: StaffDto, id: string, input: unknown, now = new Date()) {
  const change = parse(callChange, input);
  const { action } = change;
  const [call] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, parseId(id))).for("update");
  if (!call) throw new AppError(404, "That call was not found");
  if (!(await answersForClient(db, actor, call.projectId))) {
    throw new AppError(403, "Only the project’s PM or AM, or an admin, can change a call");
  }
  if (call.state !== "queued" && call.state !== "held") throw new AppError(409, "That call is no longer waiting");
  if (action === "cancel") {
    await db.update(scheduledCalls).set({ state: "cancelled", reason: `${CANCELLED_BY}${actor.name}`, updatedAt: now }).where(eq(scheduledCalls.id, call.id));
    return { state: "cancelled" as const };
  }
  if (change.action === "move") {
    const [earliestAt, latestAt] = [new Date(change.earliestAt), new Date(change.latestAt)];
    if (latestAt <= earliestAt) throw new AppError(400, "The end has to be after the start");
    if (latestAt <= now) throw new AppError(400, "That time has passed");
    // Whoever picks the time says yes to the call.
    await db
      .update(scheduledCalls)
      .set({ state: "queued", earliestAt, latestAt, approvedById: actor.id, reason: `Moved by ${actor.name}`, updatedAt: now })
      .where(eq(scheduledCalls.id, call.id));
    return { state: "queued" as const };
  }
  if (call.latestAt <= now) throw new AppError(409, "The time for this call has passed. Cancel it; the AI will suggest another if it is still needed");
  await db
    .update(scheduledCalls)
    .set({ state: "queued", approvedById: actor.id, reason: `Released by ${actor.name}`, updatedAt: now })
    .where(eq(scheduledCalls.id, call.id));
  return { state: "queued" as const };
}
