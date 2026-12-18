// Plan-based warnings shown to the PM when a handoff is submitted. None of them stops
// an acceptance: they say what is worth a second look. Pure, so tests share it.
import { type DateFlexibility, type PaymentStatus, type RevisionTerms } from "./handoff";

export type CheckInput = {
  /** Deliverables front sales ticked or typed. */
  deliverables: string[] | null;
  /** The inclusion lines of the book's current plans. */
  planLines: string[];
  revisionTerms: RevisionTerms | null;
  extrasGiven: string | null;
  needsSignoff: boolean | null;
  targetDate: string | null;
  dateFlexibility: DateFlexibility | null;
  paymentStatus: PaymentStatus | null;
  workMayStartUnpaid: boolean | null;
  /** Whether any work card has moved past To do. */
  workStarted: boolean;
  riskFlags: string[] | null;
  /** Today in the business time zone, as YYYY-MM-DD. */
  today: string;
};

const norm = (line: string) => line.trim().toLowerCase().replace(/\s+/g, " ");

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function handoffChecks(i: CheckInput): string[] {
  const out: string[] = [];
  const planned = new Set(i.planLines.map(norm));
  const extra = (i.deliverables ?? []).filter((d) => !planned.has(norm(d)));
  if (extra.length > 0) {
    out.push(`Promised beyond the plan: ${extra.join("; ")}. Check the plan covers it, or add it as work.`);
  }
  if (i.revisionTerms === "unlimited_verbal" && !i.needsSignoff) {
    out.push("Unlimited revisions were promised verbally, with no PM sign-off asked for.");
  }
  if (i.extrasGiven && !i.needsSignoff) {
    out.push("Free items or a discount were given, with no PM sign-off asked for.");
  }
  if (
    i.paymentStatus &&
    i.paymentStatus !== "paid_in_full" &&
    i.workMayStartUnpaid === false &&
    i.workStarted
  ) {
    out.push("Sales says work should wait for the balance, but work has already started.");
  }
  if (i.targetDate && i.dateFlexibility === "fixed" && daysBetween(i.today, i.targetDate) < 30) {
    out.push(`The date is fixed and under 30 days away (${i.targetDate}). Check the plan can meet it.`);
  }
  const risky = (i.riskFlags ?? []).filter((f) => f === "refund_talk" || f === "pressured_to_buy");
  if (risky.length > 0 && !i.needsSignoff) {
    out.push("The client may be unhappy with the sale. The account manager should speak to them first.");
  }
  return out;
}

