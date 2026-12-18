// Calls the AI may queue for June. Pure: the screen, the planner and the gate share it. The AI
// only chooses which kind of call suits a book right now; code decides if it may be placed, to
// whom, and when. Nothing here can name a phone number.
import { z } from "zod";

import { AGENT_FLOWS } from "./agent";
import { dateIn } from "./dates";
import { mayCallOn } from "./contact-window";
import type { Weekday } from "./handoff";
import type { BusinessHours } from "./reminders";

export const CALL_PROMPT_VERSION = "calls-1";

export const CALL_STATES = ["queued", "held", "placed", "done", "failed", "cancelled"] as const;
export type CallState = (typeof CALL_STATES)[number];

export const CALL_STATE_LABELS: Record<CallState, string> = {
  queued: "Queued",
  held: "Waiting for the account team",
  placed: "Ringing or in progress",
  done: "Finished",
  failed: "Could not be placed",
  cancelled: "Cancelled",
};

/** Fixed in code, like the email limits. */
export const CALL_LIMITS = {
  /** Calls the autopilot places in a day, across all books. */
  perDay: 3,
  /** Times one kind of call is tried for one book in a week (the first, and one retry). */
  triesPerWeek: 2,
  /** Days between status calls while a book is active. */
  statusEveryDays: 14,
  /** Business days a client's email may go unanswered before an extra status call is offered. */
  unansweredBusinessDays: 2,
} as const;

export const DEFAULT_CALL_HOURS = "09:00-18:00";

const reasoning = {
  rationale: z.string().min(1).max(300),
  evidence: z.array(z.string().max(200)).max(5),
};

/** The planner's answer: at most one call, of a kind it was offered. Or none. */
export const callPlan = z.strictObject({
  actions: z
    .array(
      z.discriminatedUnion("type", [
        z.strictObject({
          type: z.literal("queue_call"),
          flow: z.enum(AGENT_FLOWS),
          ...reasoning,
        }),
        z.strictObject({ type: z.literal("none"), ...reasoning }),
      ]),
    )
    .max(1),
});
export type CallPlan = z.infer<typeof callPlan>;

export type ScheduledCallDto = {
  id: string;
  projectId: string;
  bookTitle: string;
  flow: (typeof AGENT_FLOWS)[number];
  state: CallState;
  earliestAt: string;
  latestAt: string;
  reason: string | null;
  attempt: number;
  approved: boolean;
};

/** The UTC instant at which a zone's clock shows this many minutes into this date (YYYY-MM-DD). */
export function zonedTime(date: string, minutes: number, timeZone: string) {
  const [y, m, d] = date.split("-").map(Number);
  const wanted = Date.UTC(y, m - 1, d, 0, minutes);
  const offsetAt = (instant: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(new Date(instant))
        .map((part) => [part.type, part.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - instant;
  };
  // Twice, so a change of clock between the guess and the answer is allowed for.
  const first = wanted - offsetAt(wanted);
  return new Date(wanted - offsetAt(first));
}

/** The next stretch of call hours that still has at least this long to run, in the client's zone, on a day they may be rung. */
export function nextCallWindow(
  now: Date,
  timeZone: string,
  hours: BusinessHours,
  atLeastMinutes = 30,
  days: readonly Weekday[] | null = null,
) {
  for (let ahead = 0; ahead < 10; ahead += 1) {
    const day = dateIn(timeZone, new Date(now.getTime() + ahead * 86_400_000));
    if (!mayCallOn(day, days)) continue;
    const start = zonedTime(day, hours.start, timeZone);
    const end = zonedTime(day, hours.end, timeZone);
    if (end.getTime() - now.getTime() < atLeastMinutes * 60_000) continue;
    return { earliestAt: new Date(Math.max(start.getTime(), now.getTime())), latestAt: end };
  }
  return null;
}
