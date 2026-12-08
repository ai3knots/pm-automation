// What was asked for in each revision round, complimentary work, and what is
// past its allowance. Staff only. A round beyond the allowance is flagged, never
// refused: pricing it is a human decision.
import { and, asc, eq, inArray, ne } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  complimentaryEvents,
  deliverableVersions,
  projects,
  revisionItems,
  tasks,
  versionEvents,
} from "../db/schema";
import {
  deliverableTitle,
  type OverAllowanceItem,
  type RevisionsDto,
  type StaffDto,
  REVISION_ITEM_STATUS_LABELS,
} from "../lib/domain";
import { isAdmin, managesAccounts } from "../lib/roles";
import { asDeliverable, getDeliverable, isClientWork, lockDeliverable } from "./deliverables";
import { AppError } from "./errors";
import { onAccountTeam } from "./projects";
import { hasReachedClient } from "./reached-client";
import { roundSummaries, standingComplimentary, standingRounds } from "./round-state";
import { recordChange } from "./timeline";
import {
  complimentaryApprove,
  complimentaryWithdraw,
  parse,
  parseId,
  revisionItemCreate,
  revisionItemUpdate,
} from "./validation";

/** Complimentary work is approved by the project's AM or an admin (SOP slide 7). */
export function canApproveComplimentary(actor: Pick<StaffDto, "id" | "role">, amId: string | null) {
  return isAdmin(actor.role) || (actor.id === amId && managesAccounts(actor.role));
}

async function amOf(db: Db, projectId: string) {
  const [project] = await db
    .select({ amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  return project.amId;
}

export async function getRevisions(
  db: Db,
  actor: StaffDto,
  deliverableId: string,
): Promise<RevisionsDto> {
  const deliverable = await getDeliverable(db, deliverableId);
  const { id } = deliverable;
  const rounds = (await standingRounds(db, [id])).get(id) ?? [];
  const complimentary = (await standingComplimentary(db, [id])).get(id) ?? [];
  const eventIds = rounds.map((r) => r.event.id);
  const items = eventIds.length
    ? await db
        .select()
        .from(revisionItems)
        .where(inArray(revisionItems.eventId, eventIds))
        .orderBy(asc(revisionItems.position))
    : [];
  const forRound = (eventId: string) => complimentary.find((c) => c.roundEventId === eventId);
  return {
    summary: deliverable.rounds,
    rounds: rounds.map(({ event, versionNumber }, index) => {
      const free = forRound(event.id) ?? null;
      const { policy, allowed } = deliverable.rounds;
      return {
        eventId: event.id,
        round: index + 1,
        versionNumber,
        saidAt: event.saidAt!.toISOString(),
        channel: event.channel!,
        items: items
          .filter((item) => item.eventId === event.id)
          .map(({ id, description, status }) => ({ id, description, status })),
        beyondAllowance: policy === "limited" && allowed !== null && index >= allowed,
        complimentary: free,
      };
    }),
    // Includes approvals for a round that was later withdrawn, so nothing goes undocumented.
    otherComplimentary: complimentary.filter(
      (c) => !c.roundEventId || !eventIds.includes(c.roundEventId),
    ),
    canApproveComplimentary: canApproveComplimentary(actor, await amOf(db, deliverable.projectId)),
    canChoosePath:
      deliverable.type === "editorial_review" && (await hasReachedClient(db, deliverable)),
    path: deliverable.revisionPath,
  };
}

/** The deliverable a revision round belongs to, if the request still stands. */
async function roundOf(db: Db, deliverableId: string, eventId: string) {
  const rounds = (await standingRounds(db, [deliverableId])).get(deliverableId) ?? [];
  const index = rounds.findIndex((r) => r.event.id === eventId);
  if (index < 0) throw new AppError(400, "That revision round is not on this deliverable");
  return index + 1;
}

async function eventDeliverable(db: Db, eventId: string) {
  const [row] = await db
    .select({ deliverableId: deliverableVersions.deliverableId })
    .from(versionEvents)
    .innerJoin(deliverableVersions, eq(versionEvents.versionId, deliverableVersions.id))
    .where(eq(versionEvents.id, eventId));
  if (!row) throw new AppError(404, "Revision round not found");
  return row.deliverableId;
}

/** Adds something the client asked for in an existing round. It stays one round. */
export async function addRevisionItem(db: Db, actor: StaffDto, eventId: string, input: unknown) {
  const { description } = parse(revisionItemCreate, input);
  return db.transaction(async (tx) => {
    const deliverable = await lockDeliverable(tx, await eventDeliverable(tx, parseId(eventId)));
    const round = await roundOf(tx, deliverable.id, eventId);
    await tx.insert(revisionItems).values({ eventId, description });
    await recordChange(
      tx,
      actor,
      deliverable.projectId,
      `${deliverableTitle(deliverable)}: a requested change added to revision round ${round}`,
    );
    return { added: true };
  });
}

export async function updateRevisionItem(db: Db, actor: StaffDto, itemId: string, input: unknown) {
  const { status } = parse(revisionItemUpdate, input);
  return db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(revisionItems)
      .where(eq(revisionItems.id, parseId(itemId)))
      .for("update");
    if (!item) throw new AppError(404, "Requested change not found");
    if (item.status === status) return { status };
    const deliverable = await lockDeliverable(tx, await eventDeliverable(tx, item.eventId));
    const round = await roundOf(tx, deliverable.id, item.eventId);
    await tx.update(revisionItems).set({ status }).where(eq(revisionItems.id, item.id));
    // The client's words stay off the timeline.
    await recordChange(
      tx,
      actor,
      deliverable.projectId,
      `${deliverableTitle(deliverable)}: a requested change in revision round ${round} marked ${REVISION_ITEM_STATUS_LABELS[status].toLowerCase()}`,
    );
    return { status };
  });
}

export async function approveComplimentary(
  db: Db,
  actor: StaffDto,
  deliverableId: string,
  input: unknown,
) {
  const { note, roundEventId } = parse(complimentaryApprove, input);
  return db.transaction(async (tx) => {
    const deliverable = await lockDeliverable(tx, deliverableId);
    if (!canApproveComplimentary(actor, await amOf(tx, deliverable.projectId))) {
      throw new AppError(403, "Only the project's AM or an admin can approve complimentary work");
    }
    let about = "complimentary work";
    if (roundEventId) {
      const round = await roundOf(tx, deliverable.id, roundEventId);
      const standing = (await standingComplimentary(tx, [deliverable.id])).get(deliverable.id);
      if (standing?.some((c) => c.roundEventId === roundEventId)) {
        throw new AppError(409, "That round is already complimentary");
      }
      about = `revision round ${round} as complimentary`;
    }
    await tx.insert(complimentaryEvents).values({
      deliverableId: deliverable.id,
      roundEventId,
      kind: "approved",
      actorId: actor.id,
      note,
    });
    await recordChange(
      tx,
      actor,
      deliverable.projectId,
      `${deliverableTitle(deliverable)}: approved ${about}`,
    );
    return { approved: true };
  });
}

export async function withdrawComplimentary(db: Db, actor: StaffDto, id: string, input: unknown) {
  const { note } = parse(complimentaryWithdraw, input);
  return db.transaction(async (tx) => {
    const [approval] = await tx
      .select()
      .from(complimentaryEvents)
      .where(eq(complimentaryEvents.id, parseId(id)));
    if (approval?.kind !== "approved") throw new AppError(404, "Approval not found");
    const deliverable = await lockDeliverable(tx, approval.deliverableId);
    if (!canApproveComplimentary(actor, await amOf(tx, deliverable.projectId))) {
      throw new AppError(403, "Only the project's AM or an admin can withdraw it");
    }
    const [row] = await tx
      .insert(complimentaryEvents)
      .values({
        deliverableId: deliverable.id,
        roundEventId: approval.roundEventId,
        kind: "withdrawn",
        withdrawsId: approval.id,
        actorId: actor.id,
        note,
      })
      // The only possible conflict is a second withdrawal.
      .onConflictDoNothing()
      .returning({ id: complimentaryEvents.id });
    if (!row) throw new AppError(409, "That approval has already been withdrawn");
    await recordChange(
      tx,
      actor,
      deliverable.projectId,
      `${deliverableTitle(deliverable)}: a complimentary approval was withdrawn`,
    );
    return { withdrawn: true };
  });
}

/** Deliverables past their allowance on live projects, for the account team or an admin. */
export async function listOverAllowance(db: Db, staff: StaffDto): Promise<OverAllowanceItem[]> {
  const found = await db
    .select({ task: tasks, project: projects })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(
      and(
        isClientWork,
        ne(tasks.stage, "cancelled"),
        inArray(projects.state, ["active", "on_hold"]),
        isAdmin(staff.role) ? undefined : onAccountTeam(db, staff.id),
      ),
    );
  const rows = found.map(({ task, project }) => ({ deliverable: asDeliverable(task), project }));
  const summaries = await roundSummaries(
    db,
    rows.map((row) => row.deliverable.id),
  );
  return rows.flatMap(({ deliverable: d, project }) => {
    const rounds = summaries.get(d.id)!;
    if (rounds.over === 0) return [];
    return [
      {
        deliverableId: d.id,
        projectId: project.id,
        bookTitle: project.bookTitle,
        title: deliverableTitle(d),
        rounds,
      },
    ];
  });
}
