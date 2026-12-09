// What the AI did on a day, in words a person can read in a minute. Counted from the log of
// everything it did or was stopped from doing, so it cannot say more than happened.
import { and, count, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentProposals, aiActions, projects, scheduledCalls } from "../../db/schema";
import {
  AUTOPILOT_KINDS,
  AUTOPILOT_LABELS,
  type AutopilotKind,
  type DigestDto,
} from "../../lib/ai-autopilot";
import { zonedTime } from "../../lib/ai-calls";
import { dateIn } from "../../lib/dates";
import { businessTimeZone } from "../time-zone";

const ATTENTION_SHOWN = 15;

/** A YYYY-MM-DD date moved by some days. */
export function shiftDay(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** One day's digest. `day` is a YYYY-MM-DD in the business time zone; the default is today. */
export async function buildDigest(db: Db, { day, now = new Date() }: { day?: string; now?: Date } = {}): Promise<DigestDto> {
  const zone = businessTimeZone();
  const date = day ?? dateIn(zone, now);
  const start = zonedTime(date, 0, zone);
  const end = zonedTime(shiftDay(date, 1), 0, zone);
  const inDay = and(gte(aiActions.createdAt, start), lt(aiActions.createdAt, end), ne(aiActions.kind, "settings"));

  const counts = await db
    .select({ kind: aiActions.kind, decision: aiActions.decision, n: count() })
    .from(aiActions)
    .where(inDay)
    .groupBy(aiActions.kind, aiActions.decision);
  const known = new Set<string>(AUTOPILOT_KINDS);
  const kinds = [...new Set(counts.map((c) => c.kind))]
    .sort((a, b) => Number(!known.has(a)) - Number(!known.has(b)) || a.localeCompare(b))
    .map((kind) => {
      const of = (decision: string) => counts.find((c) => c.kind === kind && c.decision === decision)?.n ?? 0;
      return {
        kind,
        label: known.has(kind) ? AUTOPILOT_LABELS[kind as AutopilotKind] : kind,
        done: of("executed"),
        waiting: of("queued"),
        stopped: of("dropped"),
        failed: of("failed"),
      };
    });

  const attention = await db
    .select({ bookTitle: projects.bookTitle, summary: aiActions.summary, reason: aiActions.reason, decision: aiActions.decision })
    .from(aiActions)
    .leftJoin(projects, eq(aiActions.projectId, projects.id))
    .where(and(inDay, inArray(aiActions.decision, ["queued", "failed"])))
    .orderBy(desc(aiActions.createdAt))
    .limit(ATTENTION_SHOWN);

  const [{ suggestions }] = await db
    .select({ suggestions: count() })
    .from(agentProposals)
    .where(eq(agentProposals.status, "pending"));
  const [{ heldCalls }] = await db
    .select({ heldCalls: sql<number>`count(*)::int` })
    .from(scheduledCalls)
    .where(eq(scheduledCalls.state, "held"));

  return { date, kinds, attention, waitingNow: { suggestions, heldCalls } };
}

/** The digest as plain text, for the terminal. */
export function formatDigest(d: DigestDto) {
  const lines = [`What the AI did on ${d.date}`, ""];
  if (d.kinds.length === 0) lines.push("Nothing.");
  for (const k of d.kinds) {
    const parts = [
      k.done && `${k.done} done`,
      k.waiting && `${k.waiting} waiting for a person`,
      k.stopped && `${k.stopped} stopped by a safety check`,
      k.failed && `${k.failed} failed`,
    ].filter(Boolean);
    lines.push(`${k.label}: ${parts.join(", ")}`);
  }
  if (d.attention.length > 0) {
    lines.push("", "For a person to look at:");
    for (const a of d.attention) {
      lines.push(`- ${a.summary}${a.bookTitle ? ` (${a.bookTitle})` : ""}${a.reason ? `: ${a.reason}` : ""}`);
    }
  }
  lines.push("", `Waiting now: ${d.waitingNow.suggestions} suggestion${d.waitingNow.suggestions === 1 ? "" : "s"} in the Agent inbox, ${d.waitingNow.heldCalls} held call${d.waitingNow.heldCalls === 1 ? "" : "s"}.`);
  return lines.join("\n");
}
