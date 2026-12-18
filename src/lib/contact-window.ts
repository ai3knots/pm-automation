// When a client asked to be rung. Sales types it in the handoff as free text ("after 5", "mornings"),
// so this reads the common ways of saying it and gives a window of the day, in the client's own
// zone. Pure: the call planner, the gate and June's call-back offers all share it.
import { dateIn } from "./dates";
import { WEEKDAYS, type Weekday } from "./handoff";
import type { BusinessHours } from "./reminders";

/** Never earlier or later than this in the client's day, whatever was typed. */
export const SAFE_CALL_HOURS: BusinessHours = { start: 8 * 60, end: 21 * 60 };

const PARTS_OF_DAY: { word: RegExp; hours: BusinessHours; name: string }[] = [
  { word: /\bmorning/, hours: { start: 9 * 60, end: 12 * 60 }, name: "morning" },
  { word: /\bafternoon/, hours: { start: 12 * 60, end: 17 * 60 }, name: "afternoon" },
  { word: /\bevening|\bnight/, hours: { start: 17 * 60, end: 21 * 60 }, name: "evening" },
];

const TIME = "(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?";

function clock(hour: number, minute: string | undefined, meridiem: string | undefined, guess: "am" | "pm" | null) {
  const m = minute ? Number(minute) : 0;
  if (hour > 24 || m > 59) return null;
  const mark = (meridiem ?? guess)?.[0];
  let h = hour;
  if (mark === "p" && h < 12) h += 12;
  if (mark === "a" && h === 12) h = 0;
  return h * 60 + m;
}

/** With no am or pm said, a small hour is the afternoon or evening and a larger one the morning. */
const guessFor = (hour: number): "am" | "pm" | null => (hour >= 1 && hour <= 7 ? "pm" : hour >= 8 && hour <= 11 ? "am" : null);

const clamp = (start: number, end: number): BusinessHours | null => {
  const s = Math.max(start, SAFE_CALL_HOURS.start);
  const e = Math.min(end, SAFE_CALL_HOURS.end);
  return s < e ? { start: s, end: e } : null;
};

/** The window the client asked for, or null when it was left open, unclear or entirely out of safe hours. */
export function parseContactHours(text: string | null | undefined): BusinessHours | null {
  const said = (text ?? "").toLowerCase().trim();
  if (!said || /\b(any ?time|flexible|no preference|whenever|anything)\b/.test(said)) return null;

  const range = new RegExp(`${TIME}\\s*(?:-|–|—|to|until|till)\\s*${TIME}`).exec(said);
  if (range) {
    const [, h1, m1, a1, h2, m2, a2] = range;
    const first = Number(h1);
    const last = Number(h2);
    // "5-8" is the evening and "9-5" the working day. A single am or pm is shared when the other has none.
    const startMark = a1 ?? a2 ?? guessFor(first);
    const endMark = a2 ?? (startMark.startsWith("p") && !a1 ? "pm" : a1?.startsWith("p") ? "pm" : guessFor(last));
    let start = clock(first, m1, startMark, null);
    const end = clock(last, m2, endMark ?? undefined, null);
    if (start === null || end === null) return null;
    // "11 to 2pm" shares the pm and runs backwards, so the start was the morning.
    if (start >= end && !a1) start = clock(first, m1, "am", null);
    return start !== null && start < end ? clamp(start, end) : null;
  }

  const after = new RegExp(`\\b(?:after|from|starting|past)\\s+${TIME}`).exec(said);
  if (after) {
    const start = clock(Number(after[1]), after[2], after[3], after[3] ? null : guessFor(Number(after[1])));
    return start === null ? null : clamp(start, SAFE_CALL_HOURS.end);
  }
  const before = new RegExp(`\\b(?:before|until|till|by)\\s+${TIME}`).exec(said);
  if (before) {
    const end = clock(Number(before[1]), before[2], before[3], before[3] ? null : guessFor(Number(before[1])));
    return end === null ? null : clamp(SAFE_CALL_HOURS.start, end);
  }

  // Several parts of the day ("mornings and evenings"): the first one said is used.
  const found = PARTS_OF_DAY.map((part) => ({ part, at: said.search(part.word) }))
    .filter((f) => f.at >= 0)
    .sort((a, b) => a.at - b.at)[0];
  return found ? found.part.hours : null;
}

/** The name of the part of the day a window falls in, for offering a call back. */
export function partOfDay(hours: BusinessHours): "morning" | "afternoon" | "evening" {
  const middle = (hours.start + hours.end) / 2;
  return middle < 12 * 60 ? "morning" : middle < 17 * 60 ? "afternoon" : "evening";
}

/** What the planner and the gate use for one client: the client's window if they gave one. */
export function callHoursFor(company: BusinessHours, contactHours: string | null | undefined): BusinessHours {
  return parseContactHours(contactHours) ?? company;
}

/** Monday to Sunday for a YYYY-MM-DD date. */
export function weekdayOf(date: string): Weekday {
  return WEEKDAYS[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];
}

/** A day the client can be rung: their chosen days, or any weekday if they named none. */
export function mayCallOn(date: string, days: readonly Weekday[] | null | undefined) {
  const day = weekdayOf(date);
  return days && days.length > 0 ? days.includes(day) : day !== "sat" && day !== "sun";
}

/** Whether this moment is on a day and inside the hours the client can be rung. */
export function inCallWindow(now: Date, timeZone: string, hours: BusinessHours, days: readonly Weekday[] | null | undefined) {
  if (!mayCallOn(dateIn(timeZone, now), days)) return false;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= hours.start && minutes < hours.end;
}

const clockText = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** One line for the planner: what the client asked for, in plain words. */
export function describeCallWindow(hours: BusinessHours, days: readonly Weekday[] | null | undefined, timeZone: string) {
  const when = `${clockText(hours.start)} to ${clockText(hours.end)}`;
  const on = days && days.length > 0 ? ` on ${days.join(", ")}` : " on weekdays";
  return `${when}${on}, ${timeZone}`;
}
