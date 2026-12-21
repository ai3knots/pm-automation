// What the upseller hands over when they sell more to a client whose project is already running:
// what was promised on top of the plan, which brief forms they sent, and any date. The PM or AM
// accepts it, and accepting turns the promises into cards. The price stays with the deal.
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { deals, projects, staffUsers, tasks } from "../db/schema";
import { promisedCard } from "../lib/card-brief";
import { formatDate } from "../lib/dates";
import { DATE_FLEXIBILITY_LABELS, type UpsellAddendum, type UpsellAddendumDto } from "../lib/handoff";
import type { StaffDto } from "../lib/domain";
import { holdsSecret } from "../lib/screen";
import { AppError } from "./errors";
import { offerPromisesForClearing, requireAcceptor, syncForms, teamOf } from "./handoff";
import { upsellAddendumInput } from "./intake-validation";
import { notify } from "./notifications";
import { recordChange, requireProject } from "./timeline";
import { parse } from "./validation";

export type UpsellAddendumInput = ReturnType<typeof parseUpsellAddendum>;

export function parseUpsellAddendum(input: unknown) {
  const values = parse(upsellAddendumInput, input);
  const lines = [...values.deliverables, values.extrasGiven, values.notes, values.signoffNote].filter(
    (v): v is string => typeof v === "string",
  );
  for (const line of lines) {
    if (holdsSecret(line)) {
      throw new AppError(400, `"${line.slice(0, 40)}" reads like a password or ID number. Take it out of the upsell handoff`);
    }
  }
  return values;
}

const reviewTitle = (dealTitle: string) => `Review upsell handoff: ${dealTitle}`;

/** Records the addendum on a closed upsell deal and tells the project's PM and AM. */
export async function attachUpsellAddendum(db: Db, actor: StaffDto, dealId: string, values: UpsellAddendumInput) {
  return db.transaction(async (tx) => {
    const [deal] = await tx.select().from(deals).where(eq(deals.id, dealId)).for("update");
    if (!deal || deal.kind !== "upsell" || !deal.projectId) throw new AppError(404, "Upsell deal not found");
    if (deal.upsellAddendum) throw new AppError(409, "This upsell already has a handoff");
    const now = new Date();
    const addendum: UpsellAddendum = {
      deliverables: values.deliverables,
      forms: values.forms,
      targetDate: values.targetDate ?? null,
      dateFlexibility: values.dateFlexibility ?? null,
      extrasGiven: values.extrasGiven ?? null,
      notes: values.notes ?? null,
      needsSignoff: values.needsSignoff,
      signoffNote: values.signoffNote ?? null,
      status: "submitted",
      submittedById: actor.id,
      submittedAt: now.toISOString(),
      acceptedById: null,
      acceptedAt: null,
    };
    await tx.update(deals).set({ upsellAddendum: addendum, updatedAt: now }).where(eq(deals.id, deal.id));

    const projectId = deal.projectId;
    const { described, changes } = await syncForms(tx, projectId, values.forms);
    await recordChange(
      tx,
      actor,
      projectId,
      `Upsell handoff recorded: ${deal.title}${described.length > 0 ? ` (${described.join("; ")})` : ""}`,
      changes,
    );
    const team = await teamOf(tx, projectId);
    const owner = team.pmId ?? team.amId;
    if (owner) {
      await tx.insert(tasks).values({
        projectId,
        title: reviewTitle(deal.title),
        description: [
          values.deliverables.length > 0 ? `Promised on top of the plan: ${values.deliverables.join("; ")}.` : "Nothing promised on top of the plan.",
          values.targetDate ? `The client wants it by ${values.targetDate}${values.dateFlexibility ? ` (${values.dateFlexibility})` : ""}.` : null,
          values.notes,
        ]
          .filter(Boolean)
          .join(" "),
        assigneeId: owner,
        priority: "medium",
        estimatedHours: 0.5,
        createdById: actor.id,
      });
    }
    for (const recipientId of new Set([team.pmId, team.amId].filter((v): v is string => !!v))) {
      if (recipientId === actor.id) continue;
      await notify(tx, {
        recipientId,
        actorId: actor.id,
        kind: "pm_handoff",
        title: `Upsell handoff: ${team.title}`,
        body: `${actor.name} sold ${deal.title} and handed it over.`,
        href: `/projects/${projectId}/handoff`,
        entityType: "project",
        entityId: projectId,
        dedupeKey: `upsell-handoff-${deal.id}`,
      });
    }
  });
}

/** The PM or AM accepts an upsell handoff. What was promised on top of the plan becomes PM cards. */
export async function acceptUpsellAddendum(db: Db, actor: StaffDto, projectId: string, dealId: string) {
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const team = await requireAcceptor(tx, actor, id, "accept an upsell handoff");
    const [deal] = await tx
      .select()
      .from(deals)
      .where(and(eq(deals.id, dealId), eq(deals.projectId, id)))
      .for("update");
    const addendum = deal?.upsellAddendum;
    if (!deal || !addendum) throw new AppError(404, "There is no upsell handoff here");
    if (addendum.status === "accepted") return;
    const now = new Date();
    await tx
      .update(deals)
      .set({ upsellAddendum: { ...addendum, status: "accepted", acceptedById: actor.id, acceptedAt: now.toISOString() }, updatedAt: now })
      .where(eq(deals.id, deal.id));
    await tx
      .update(tasks)
      .set({ stage: "completed", updatedAt: now })
      .where(and(eq(tasks.projectId, id), inArray(tasks.stage, ["onboarded", "todo", "in_progress", "review", "revisions"]), eq(tasks.title, reviewTitle(deal.title))));

    const owner = team.pmId ?? team.amId ?? actor.id;
    const existing = new Set((await tx.select({ title: tasks.title }).from(tasks).where(eq(tasks.projectId, id))).map((t) => t.title));
    await offerPromisesForClearing(tx, id, addendum.deliverables);
    for (const extra of addendum.deliverables) {
      const title = `Promised at sale: ${extra}`;
      if (existing.has(title)) continue;
      await tx.insert(tasks).values({
        projectId: id,
        title,
        ...promisedCard({
          intro: `Promised when ${deal.title} was sold: ${extra}`,
          targetDate: addendum.targetDate ? formatDate(addendum.targetDate) : null,
          flexibility: addendum.dateFlexibility ? DATE_FLEXIBILITY_LABELS[addendum.dateFlexibility].toLowerCase() : null,
          extrasGiven: addendum.extrasGiven,
          notes: addendum.notes,
        }),
        assigneeId: owner,
        priority: "medium",
        estimatedHours: 0.5,
        createdById: actor.id,
      });
    }
    if (addendum.needsSignoff) {
      const title = `PM sign-off before the client hears it: ${deal.title}`;
      if (!existing.has(title)) {
        await tx.insert(tasks).values({
          projectId: id,
          title,
          description: addendum.signoffNote ?? "Sales asked for PM sign-off on this upsell.",
          assigneeId: owner,
          priority: "high",
          estimatedHours: 0.5,
          createdById: actor.id,
        });
      }
    }
    // The client's date only fills a gap: it never moves a date the PM already works to.
    if (addendum.targetDate) {
      const [project] = await tx.select({ date: projects.clientTargetDate }).from(projects).where(eq(projects.id, id));
      if (!project?.date) {
        await tx
          .update(projects)
          .set({
            clientTargetDate: addendum.targetDate,
            clientTargetReason: `Asked for with the upsell${addendum.dateFlexibility ? ` (${addendum.dateFlexibility})` : ""}`,
            updatedAt: now,
          })
          .where(eq(projects.id, id));
      }
    }
    await recordChange(tx, actor, id, `Upsell handoff accepted: ${deal.title}`);
    if (addendum.submittedById !== actor.id) {
      await notify(tx, {
        recipientId: addendum.submittedById,
        actorId: actor.id,
        kind: "pm_handoff",
        title: `Upsell handoff accepted: ${team.title}`,
        href: `/projects/${id}/handoff`,
        entityType: "project",
        entityId: id,
        dedupeKey: `upsell-accepted-${deal.id}`,
      });
    }
  });
}

/** The upsell handoffs on a project, newest last, with who recorded and who accepted each. */
export async function listUpsellAddenda(db: Db, projectId: string): Promise<UpsellAddendumDto[]> {
  const rows = await db
    .select({ deal: deals })
    .from(deals)
    .where(and(eq(deals.projectId, projectId), eq(deals.kind, "upsell"), isNotNull(deals.upsellAddendum)))
    .orderBy(asc(deals.createdAt));
  const ids = [...new Set(rows.flatMap(({ deal }) => [deal.upsellAddendum?.submittedById, deal.upsellAddendum?.acceptedById]).filter((v): v is string => !!v))];
  const names = new Map(
    ids.length > 0
      ? (await db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers).where(inArray(staffUsers.id, ids))).map((s) => [s.id, s.name])
      : [],
  );
  return rows.flatMap(({ deal }) =>
    deal.upsellAddendum
      ? [
          {
            ...deal.upsellAddendum,
            dealId: deal.id,
            dealNumber: deal.dealNumber,
            title: deal.title,
            submittedBy: names.get(deal.upsellAddendum.submittedById) ?? null,
            acceptedBy: deal.upsellAddendum.acceptedById ? (names.get(deal.upsellAddendum.acceptedById) ?? null) : null,
          },
        ]
      : [],
  );
}
