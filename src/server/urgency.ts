// How "overdue" and "most urgent" are decided, for client work and internal tasks.

/** Overdue means the due date has passed and the work is not finished. */
export function isOverdue(item: { dueDate: string | null; status: string }, today: string) {
  const finished = ["approved", "completed", "cancelled"].includes(item.status);
  return !finished && item.dueDate !== null && item.dueDate < today;
}

/** YYYY-MM-DD strings in date order, with missing dates last. */
function compareDates(a: string | null, b: string | null) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

/** Earliest due date first (so overdue leads), then whatever has waited longest. */
export function compareUrgency(
  a: { dueDate: string | null; waitingSince?: string | null },
  b: { dueDate: string | null; waitingSince?: string | null },
) {
  return (
    compareDates(a.dueDate, b.dueDate) ||
    compareDates(a.waitingSince ?? null, b.waitingSince ?? null)
  );
}
