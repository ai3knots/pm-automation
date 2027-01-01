// Calls for June that a person on the account team schedules from a book's page. They
// join the same queue as the AI's, approved by that person, so the worker's gate still
// decides at the moment they are due: readiness, Do not call and call hours. One asked for
// now rings on the worker's next round, whatever the hour, or says at once why it cannot.
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { clients, projects, scheduledCalls, staffUsers } from "../db/schema";
import type { ProjectCallsDto } from "../lib/account-work";
import { CALL_NOW_BY, CALL_NOW_MINUTES, DEFAULT_CALL_HOURS, nextCallWindow, zonedTime } from "../lib/ai-calls";
import { FLOW_LABELS } from "../lib/agent";
import { dateIn, formatDateTime } from "../lib/dates";
import type { StaffDto } from "../lib/domain";
import { parseBusinessHours } from "../lib/reminders";
import { answersForClient, requireAccountTeam } from "./account-team";
import { gateCall } from "./ai/policy";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { recordChange } from "./timeline";
import { callSchedule, parse, parseId } from "./validation";

type Env = Record<string, string | undefined>;

const CALLS_SHOWN = 20;

/** The client's own zone, which the gate also uses when it rings. */
async function clientZone(db: Db, projectId: string) {
  const [book] = await db
    .select({ zone: clients.timeZone })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, projectId));
  if (!book) throw new AppError(404, "Project not found");
  return book.zone || businessTimeZone();
}

/** The call hours of the next weekday after today, in that zone. */
export function nextBusinessDayWindow(now: Date, zone: string, env: Env = process.env) {
  const today = dateIn(zone, now);
  const noon = new Date(`${today}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() + 1);
  const tomorrow = zonedTime(noon.toISOString().slice(0, 10), 0, zone);
  return nextCallWindow(tomorrow, zone, parseBusinessHours(env.CALL_HOURS || DEFAULT_CALL_HOURS));
}

export async function listProjectCalls(db: Db, actor: StaffDto, projectId: string): Promise<ProjectCallsDto> {
  const id = parseId(projectId);
  const timeZone = await clientZone(db, id);
  const rows = await db
    .select({ call: scheduledCalls, approvedBy: staffUsers.name })
    .from(scheduledCalls)
    .leftJoin(staffUsers, eq(scheduledCalls.approvedById, staffUsers.id))
    .where(eq(scheduledCalls.projectId, id))
    .orderBy(desc(scheduledCalls.createdAt))
    .limit(CALLS_SHOWN);
  return {
    calls: rows.map(({ call, approvedBy }) => ({
      id: call.id,
      flow: call.flow,
      state: call.state,
      earliestAt: call.earliestAt.toISOString(),
      latestAt: call.latestAt.toISOString(),
      reason: call.reason,
      approvedBy,
    })),
    canSchedule: await answersForClient(db, actor, id),
    timeZone,
  };
}

export async function scheduleCall(
  db: Db,
  actor: StaffDto,
  projectId: string,
  input: unknown,
  { now = new Date(), env = process.env }: { now?: Date; env?: Env } = {},
) {
  const values = parse(callSchedule, input);
  const id = await requireAccountTeam(db, actor, projectId, "schedule a call");
  const zone = await clientZone(db, id);
  const window =
    values.earliestAt && values.latestAt
      ? { earliestAt: new Date(values.earliestAt), latestAt: new Date(values.latestAt) }
      : values.soon
        ? { earliestAt: now, latestAt: new Date(now.getTime() + CALL_NOW_MINUTES * 60_000) }
        : nextBusinessDayWindow(now, zone, env);
  if (!window) throw new AppError(400, "No call hours are coming up. Give a time for the call");
  if (window.latestAt <= window.earliestAt) throw new AppError(400, "The end has to be after the start");
  if (window.latestAt <= now) throw new AppError(400, "That time has passed");

  const call = {
    id: randomUUID(),
    projectId: id,
    flow: values.flow,
    state: "queued" as const,
    earliestAt: window.earliestAt,
    latestAt: window.latestAt,
    // The person scheduling it is the yes a held call would wait for.
    approvedById: actor.id,
    reason: `${values.soon ? CALL_NOW_BY : "Scheduled by "}${actor.name}`,
    attempt: 1,
    createdAt: now,
  };
  if (values.soon) {
    // Whoever is waiting for the phone to ring is told now, not by a call that quietly never goes.
    const { verdict, reasons } = await gateCall(db, { ...call, sessionId: null, placedAt: null, updatedAt: now }, { now, env });
    if (verdict !== "place") throw new AppError(409, `June cannot ring now. ${reasons.join("; ")}`);
  }
  const made = await db.transaction(async (tx) => {
    // The same kind of call waiting for later is the one wanted now.
    if (values.soon) {
      await tx
        .update(scheduledCalls)
        .set({ state: "cancelled", reason: `Replaced by a call now, by ${actor.name}`, updatedAt: now })
        .where(
          and(
            eq(scheduledCalls.projectId, id),
            eq(scheduledCalls.flow, values.flow),
            inArray(scheduledCalls.state, ["queued", "held"]),
          ),
        );
    }
    const [row] = await tx.insert(scheduledCalls).values(call).onConflictDoNothing().returning({ id: scheduledCalls.id });
    return row;
  });
  if (!made) {
    throw new AppError(
      409,
      `A call of this kind (${FLOW_LABELS[values.flow]}) is already waiting for this book. Cancel it first to schedule another`,
    );
  }
  await recordChange(
    db,
    actor,
    id,
    values.soon
      ? `Call with June asked for now: ${FLOW_LABELS[values.flow]}`
      : `Call with June scheduled: ${FLOW_LABELS[values.flow]}, from ${formatDateTime(window.earliestAt.toISOString(), zone)} (${zone})`,
  );
  return {
    id: made.id,
    earliestAt: window.earliestAt.toISOString(),
    latestAt: window.latestAt.toISOString(),
  };
}
