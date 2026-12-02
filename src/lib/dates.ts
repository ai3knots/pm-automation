// Date formatting that gives the same text on the server and in the browser.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-08" to "8 Dec 2026". */
export function formatDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

function partsIn(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** The calendar date at this moment in a time zone, as YYYY-MM-DD. */
export function dateIn(timeZone: string, date: Date) {
  const { year, month, day } = partsIn(date, timeZone);
  return `${year}-${month}-${day}`;
}

/** "27 Nov 2026, 15:00". */
export function formatDateTime(iso: string, timeZone: string) {
  const date = new Date(iso);
  const { hour, minute } = partsIn(date, timeZone);
  return `${formatDate(dateIn(timeZone, date))}, ${hour}:${minute}`;
}
