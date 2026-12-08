// What was asked for in each revision round, complimentary work, and what is
// past its allowance. Staff only. A round beyond the allowance is flagged, never
// refused: pricing it is a human decision.
import { and, asc, eq, inArray, ne } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  complimentaryEvents,
  taskVersions,
  projects,
  revisionItems,
  tasks,
  versionEvents,
} from "../db/schema";
import {
  workTitle,
  type OverAllowanceItem,
  type RevisionsDto,
  type StaffDto,
  REVISION_ITEM_STATUS_LABELS,
} from "../lib/domain";
import { isAdmin, managesAccounts } from "../lib/roles";
import { asClientWork, getClientWork, isClientWork, lockClientWork } from "./client-tasks";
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
  taskId: string,
): Promise<RevisionsDto> {
  const work = await getClientWork(db, taskId);
  const { id } = work;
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
    summary: work.rounds,
    rounds: rounds.map(({ event, versionNumber }, index) => {
      const free = forRound(event.id) ?? null;
      const { policy, allowed } = work.rounds;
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
    canApproveComplimentary: canApproveComplimentary(actor, await amOf(db, work.projectId)),
    canChoosePath:
      work.type === "editorial_review" && (await hasReachedClient(db, work)),
    path: work.revisionPath,
  };
}

/** The task a revision round belongs to, if the request still stands. */
async function roundOf(db: Db, taskId: string, eventId: string) {
  const rounds = (await standingRounds(db, [taskId])).get(taskId) ?? [];
  const index = rounds.findIndex((r) => r.event.id === eventId);
  if (index < 0) throw new AppError(400, "That revision round is not on this card");
  return index + 1;
}

async function taskOfEvent(db: Db, eventId: string) {
  const [row] = await db
    .select({ taskId: taskVersions.taskId })
    .from(versionEvents)
    .innerJoin(taskVersions, eq(versionEvents.versionId, taskVersions.id))
    .where(eq(versionEvents.id, eventId));
  if (!row) throw new AppError(404, "Revision round not found");
  return row.taskId;
}

/** Adds something the client asked for in an existing round. It stays one round. */
export async function addRevisionItem(db: Db, actor: StaffDto, eventId: string, input: unknown) {
  const { description } = parse(revisionItemCreate, input);
  return db.transaction(async (tx) => {
    const work = await lockClientWork(tx, await taskOfEvent(tx, parseId(eventId)));
    const round = await roundOf(tx, work.id, eventId);
    await tx.insert(revisionItems).values({ eventId, description });
    await recordChange(
      tx,
      actor,
      work.projectId,
      `${workTitle(work)}: a requested change added to revision round ${round}`,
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
    const work = await lockClientWork(tx, await taskOfEvent(tx, item.eventId));
    const round = await roundOf(tx, work.id, item.eventId);
    await tx.update(revisionItems).set({ status }).where(eq(revisionItems.id, item.id));
    // The client's words stay off the timeline.
    await recordChange(
      tx,
      actor,
      work.projectId,
      `${workTitle(work)}: a requested change in revision round ${round} marked ${REVISION_ITEM_STATUS_LABELS[status].toLowerCase()}`,
    );
    return { status };
  });
}

export async function approveComplimentary(
  db: Db,
  actor: StaffDto,
  taskId: string,
  input: unknown,
) {
  const { note, roundEventId } = parse(complimentaryApprove, input);
  return db.transaction(async (tx) => {
    const work = await lockClientWork(tx, taskId);
    if (!canApproveComplimentary(actor, await amOf(tx, work.projectId))) {
      throw new AppError(403, "Only the project's AM or an admin can approve complimentary work");
    }
    let about = "complimentary work";
    if (roundEventId) {
      const round = await roundOf(tx, work.id, roundEventId);
      const standing = (await standingComplimentary(tx, [work.id])).get(work.id);
      if (standing?.some((c) => c.roundEventId === roundEventId)) {
        throw new AppError(409, "That round is already complimentary");
      }
      about = `revision round ${round} as complimentary`;
    }
    await tx.insert(complimentaryEvents).values({
      taskId: work.id,
      roundEventId,
      kind: "approved",
      actorId: actor.id,
      note,
    });
    await recordChange(
      tx,
      actor,
      work.projectId,
      `${workTitle(work)}: approved ${about}`,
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
    const work = await lockClientWork(tx, approval.taskId);
    if (!canApproveComplimentary(actor, await amOf(tx, work.projectId))) {
      throw new AppError(403, "Only the project's AM or an admin can withdraw it");
    }
    const [row] = await tx
      .insert(complimentaryEvents)
      .values({
        taskId: work.id,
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
      work.projectId,
      `${workTitle(work)}: a complimentary approval was withdrawn`,
    );
    return { withdrawn: true };
  });
}

/** Client work past its allowance on live projects, for the account team or an admin. */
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
  const rows = found.map(({ task, project }) => ({ work: asClientWork(task), project }));
  const summaries = await roundSummaries(
    db,
    rows.map((row) => row.work.id),
  );
  return rows.flatMap(({ work: d, project }) => {
    const rounds = summaries.get(d.id)!;
    if (rounds.over === 0) return [];
    return [
      {
        taskId: d.id,
        projectId: project.id,
        bookTitle: project.bookTitle,
        title: workTitle(d),
        rounds,
      },
    ];
  });
}
