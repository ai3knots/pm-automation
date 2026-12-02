// Reading revision rounds and what they are measured against.
//
// A round is one client response asking for changes, however many changes it
// lists. Internal returns do not count, and neither does a withdrawn request.
import { asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  complimentaryEvents,
  deliverables,
  deliverableVersions,
  projectPlans,
  projects,
  staffUsers,
  versionEvents,
} from "../db/schema";
import type { ComplimentaryDto, RevisionPolicy, RoundSummary } from "../lib/domain";
import { effective } from "./review-state";

type Plan = Pick<
  typeof projectPlans.$inferSelect,
  "id" | "name" | "category" | "status" | "revisionPolicy" | "revisionRounds"
>;
type Rule = { revisionPolicy: RevisionPolicy | null; revisionRounds: number | null };
export type Allowance = Pick<RoundSummary, "policy" | "allowed" | "source">;

const NOT_CONFIRMED: Allowance = { policy: null, allowed: null, source: null };

const from = (rule: Rule, source: string): Allowance =>
  rule.revisionPolicy
    ? { policy: rule.revisionPolicy, allowed: rule.revisionRounds, source }
    : NOT_CONFIRMED;

/**
 * What covers a deliverable's revisions: the purchase chosen for it; otherwise
 * the project's publishing or ghostwriting plan; or, with nothing purchased on
 * record, the rule typed in by hand. Plans that disagree leave it unconfirmed.
 */
export function allowanceFor(plans: Plan[], byHand: Rule, chosenId: string | null): Allowance {
  const live = plans.filter((p) => p.status !== "cancelled");
  const chosen = live.find((p) => p.id === chosenId);
  if (chosen) return from(chosen, chosen.name);
  if (live.length === 0) return from(byHand, "entered by hand");
  const core = live.filter((p) => p.category === "publishing" || p.category === "ghostwriting");
  const agree = core.every(
    (p) =>
      p.revisionPolicy === core[0].revisionPolicy && p.revisionRounds === core[0].revisionRounds,
  );
  return core.length > 0 && agree
    ? from(core[0], core.map((p) => p.name).join(", "))
    : NOT_CONFIRMED;
}

/** Each deliverable's standing change requests, oldest first, across its versions. */
export async function standingRounds(db: Db, deliverableIds: string[]) {
  const rows = await db
    .select({
      deliverableId: deliverableVersions.deliverableId,
      versionNumber: deliverableVersions.number,
      event: versionEvents,
    })
    .from(versionEvents)
    .innerJoin(deliverableVersions, eq(versionEvents.versionId, deliverableVersions.id))
    .where(inArray(deliverableVersions.deliverableId, deliverableIds))
    .orderBy(asc(versionEvents.sequence));

  return new Map(
    deliverableIds.map((id) => {
      const history = rows.filter((row) => row.deliverableId === id);
      // Withdrawals apply within a version.
      const standing = [...new Set(history.map((row) => row.versionNumber))].flatMap((number) =>
        effective(
          history.filter((row) => row.versionNumber === number),
          (row) => row.event.kind,
        ),
      );
      const rounds = standing
        .filter((row) => row.event.kind === "client_changes_requested")
        .sort((a, b) => a.event.sequence - b.event.sequence);
      return [id, rounds] as const;
    }),
  );
}

export type StandingComplimentary = ComplimentaryDto & { roundEventId: string | null };

/** Complimentary approvals that have not been withdrawn, by deliverable. */
export async function standingComplimentary(db: Db, deliverableIds: string[]) {
  const rows = await db
    .select({ event: complimentaryEvents, approvedBy: staffUsers.name })
    .from(complimentaryEvents)
    .innerJoin(staffUsers, eq(complimentaryEvents.actorId, staffUsers.id))
    .where(inArray(complimentaryEvents.deliverableId, deliverableIds))
    .orderBy(asc(complimentaryEvents.sequence));
  const withdrawn = new Set(rows.map((row) => row.event.withdrawsId));
  const standing = rows.filter(
    (row) => row.event.kind === "approved" && !withdrawn.has(row.event.id),
  );
  return new Map(
    deliverableIds.map((id) => [
      id,
      standing
        .filter((row) => row.event.deliverableId === id)
        .map(({ event, approvedBy }) => ({
          id: event.id,
          note: event.note,
          approvedBy,
          approvedAt: event.createdAt.toISOString(),
          roundEventId: event.roundEventId,
        })),
    ]),
  );
}

export function summarize(
  allowance: Allowance,
  roundIds: string[],
  complimentary: StandingComplimentary[],
): RoundSummary {
  const beyond =
    allowance.policy === "limited" && allowance.allowed !== null
      ? roundIds.slice(allowance.allowed)
      : [];
  const over = beyond.filter((id) => !complimentary.some((c) => c.roundEventId === id)).length;
  return { ...allowance, used: roundIds.length, over };
}

/** The round summary for each of these deliverables. */
export async function roundSummaries(db: Db, deliverableIds: string[]) {
  const items = await db
    .select({
      id: deliverables.id,
      projectId: deliverables.projectId,
      planId: deliverables.planId,
      revisionPolicy: projects.revisionPolicy,
      revisionRounds: projects.revisionRounds,
    })
    .from(deliverables)
    .innerJoin(projects, eq(deliverables.projectId, projects.id))
    .where(inArray(deliverables.id, deliverableIds));
  const plans = await db
    .select()
    .from(projectPlans)
    .where(
      inArray(
        projectPlans.projectId,
        items.map((d) => d.projectId),
      ),
    );
  const rounds = await standingRounds(db, deliverableIds);
  const complimentary = await standingComplimentary(db, deliverableIds);

  return new Map(
    items.map((d) => {
      const allowance = allowanceFor(
        plans.filter((p) => p.projectId === d.projectId),
        d,
        d.planId,
      );
      const ids = (rounds.get(d.id) ?? []).map((r) => r.event.id);
      return [d.id, summarize(allowance, ids, complimentary.get(d.id) ?? [])];
    }),
  );
}
