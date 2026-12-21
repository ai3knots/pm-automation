// When the CRM nudges people, and when a nudge becomes an escalation. Pure, so the
// screens, the worker and the tests all count days the same way.
//
// Days are business days: Monday to Friday, never weekends. Nothing is raised outside
// business hours, so no card appears in the middle of the night.

export const REMINDER_KINDS = [
  "forms_unreturned",
  "forms_call",
  "dates_unconfirmed",
  "client_waiting",
  "review_waiting",
  "ready_unsent",
] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/** Business days a thing may wait before the first reminder. */
export const REMINDER_LIMITS: Record<ReminderKind, number> = {
  // Forms emailed to the client and not sent back: a reminder email the next business day.
  forms_unreturned: 1,
  // Still not back after three: June is lined up to ring them, for the account team to approve.
  forms_call: 3,
  // A form came back and its client work still has no dates: the PM promised them within a day.
  dates_unconfirmed: 1,
  // Client work with the client, or waiting on something from them.
  client_waiting: 5,
  // Client work waiting for the PM's internal review.
  review_waiting: 1,
  // Client work that passed review and is ready for the client, but has not been sent.
  ready_unsent: 2,
};

/** A reminder that is still standing after this many limits goes to the PM and the AM. */
const ESCALATE_AFTER_LIMITS = 2;
/** The forms reminder is first sent at one day, and escalates only once the call is due as well. */
const ESCALATE_FACTOR: Partial<Record<ReminderKind, number>> = { forms_unreturned: 3 };

export const REMINDER_LABELS: Record<ReminderKind, string> = {
  forms_unreturned: "Forms not returned",
  forms_call: "Forms still not returned, call June to chase",
  dates_unconfirmed: "Dates still to confirm after a form came back",
  client_waiting: "Waiting on the client",
  review_waiting: "Waiting for internal review",
  ready_unsent: "Ready for the client, not sent",
};

const DAY = 24 * 60 * 60 * 1000;

const asUtc = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
};

/** Monday to Friday. `date` is YYYY-MM-DD. */
export const isWeekday = (date: string) => {
  const day = new Date(asUtc(date)).getUTCDay();
  return day !== 0 && day !== 6;
};

/**
 * Weekdays after `from`, up to and including `to`. Sent on a Monday, the same
 * Monday is 0, Tuesday 1, and the next Monday is 5 whatever the weekend did.
 */
export function businessDaysSince(from: string, to: string) {
  let days = 0;
  for (let at = asUtc(from) + DAY; at <= asUtc(to); at += DAY) {
    const day = new Date(at).getUTCDay();
    if (day !== 0 && day !== 6) days += 1;
  }
  return days;
}

/** 0: nothing yet. 1: remind. 2: it has stood for twice as long, so escalate. */
export function reminderLevel(kind: ReminderKind, since: string, today: string): 0 | 1 | 2 {
  const waited = businessDaysSince(since, today);
  const limit = REMINDER_LIMITS[kind];
  if (waited >= limit * (ESCALATE_FACTOR[kind] ?? ESCALATE_AFTER_LIMITS)) return 2;
  return waited >= limit ? 1 : 0;
}

/** The next weekday that is at least `days` weekdays after `from` (YYYY-MM-DD). */
export function addBusinessDays(from: string, days: number) {
  let at = asUtc(from);
  let left = days;
  while (left > 0) {
    at += DAY;
    const day = new Date(at).getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return new Date(at).toISOString().slice(0, 10);
}

export type BusinessHours = { start: number; end: number };

export const DEFAULT_BUSINESS_HOURS = "09:00-18:00";

/** "09:00-18:00" as minutes into the day. Anything else is refused, not guessed at. */
export function parseBusinessHours(text: string = DEFAULT_BUSINESS_HOURS): BusinessHours {
  const found = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!found) throw new Error(`Business hours should look like 09:00-18:00, not "${text}"`);
  const [start, end] = [Number(found[1]) * 60 + Number(found[2]), Number(found[3]) * 60 + Number(found[4])];
  if (start >= end || end > 24 * 60) throw new Error(`Business hours should end after they start: "${text}"`);
  return { start, end };
}

/** A weekday, within the hours, in the time zone the business keeps. */
export function inBusinessHours(now: Date, timeZone: string, hours: BusinessHours) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  if (!isWeekday(`${parts.year}-${parts.month}-${parts.day}`)) return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= hours.start && minutes < hours.end;
}
