// Two times to offer when now is a bad moment. Only suggestions: a person confirms.
import { mayCallOn, partOfDay } from "./contact-window";
import type { Weekday } from "./handoff";
import type { BusinessHours } from "./reminders";

const DAY = 24 * 60 * 60_000;

/**
 * `today` is YYYY-MM-DD. Gives the next two days the client can be rung, one morning and one
 * afternoon, or both in the part of the day the client asked for, on the days they named.
 */
export function callbackSlots(
  today: string,
  preference: { hours: BusinessHours | null; days: readonly Weekday[] | null } = { hours: null, days: null },
) {
  const slots: string[] = [];
  const start = Date.parse(`${today}T12:00:00Z`);
  const asked = preference.hours ? partOfDay(preference.hours) : null;
  for (let ahead = 1; slots.length < 2 && ahead < 60; ahead++) {
    const date = new Date(start + ahead * DAY);
    if (!mayCallOn(date.toISOString().slice(0, 10), preference.days)) continue;
    const day =
      ahead === 1
        ? "tomorrow"
        : date.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
    slots.push(`${day} ${asked ?? (slots.length === 0 ? "morning" : "afternoon")}`);
  }
  return slots;
}
