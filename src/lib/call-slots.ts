// Two times to offer when now is a bad moment. Only suggestions: a person confirms.
const WEEKEND = [0, 6];
const DAY = 24 * 60 * 60_000;

/** `today` is YYYY-MM-DD. Gives the next two working days, one morning and one afternoon. */
export function callbackSlots(today: string) {
  const slots: string[] = [];
  const start = Date.parse(`${today}T12:00:00Z`);
  for (let ahead = 1; slots.length < 2; ahead++) {
    const date = new Date(start + ahead * DAY);
    if (WEEKEND.includes(date.getUTCDay())) continue;
    const day =
      ahead === 1
        ? "tomorrow"
        : date.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
    slots.push(`${day} ${slots.length === 0 ? "morning" : "afternoon"}`);
  }
  return slots;
}
