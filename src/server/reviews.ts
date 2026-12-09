// Internal review, then the client's answer. Nothing reaches the client without
// review (SOP slides 7 and 9), and every decision is only ever added to.
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  type BeforeDecision,
  taskVersions,
  projects,
  revisionItems,
  tasks,
  versionEvents,
} from "../db/schema";
import { canReview, clientStatus, whoseMove } from "../lib/client-task";
import { dateIn, formatDate } from "../lib/dates";
import {
  COVER_CHECKS,
  type CoverChecks,
  DECISION_CHANNEL_LABELS,
  type DecisionChannel,
  workTitle,
  REVIEW_KIND_LABELS,
  type ReviewKind,
  type ReviewQueueItem,
  type StaffDto,
} from "../lib/domain";
import type { TaskStage } from "../lib/task-board";
import {
  asClientWork,
  type ClientWorkRow,
  describeChanges,
  getClientWork,
  isClientWork,
  lockClientWork,
} from "./client-tasks";
import { AppError } from "./errors";
import { asAccountManager } from "./plan-work";
import { currentVersionEvents, effective, isClientDecision, reviewState } from "./review-state";
import { businessTimeZone } from "./time-zone";
import { announceCompleted } from "./task-dependencies";
import { diff, recordChange } from "./timeline";
import { compareUrgency } from "./urgency";
import { parse, reviewAction } from "./validation";

export { canReview };

/** A cover needs all six checks passed, or a written reason for going ahead anyway. */
function coverVerdict(checks: CoverChecks | undefined, overrideReason: string | null | undefined) {
  if (!checks) throw new AppError(400, "Answer the six cover checks");
  const failed = COVER_CHECKS.filter((c) => !checks[c.key]);
  if (failed.length > 0 && !overrideReason) {
    const names = failed.map((c) => c.label).join("; ");
    throw new AppError(400, `Return it, or give a reason for approving without: ${names}`);
  }
  return { checks, failed: failed.length, overrideReason: failed.length ? overrideReason : null };
}

export async function reviewClientWork(
  db: Db,
  actor: StaffDto,
  taskId: string,
  input: unknown,
) {
  const values = parse(reviewAction, input);
  return db.transaction(async (tx) => {
    const current = await lockClientWork(tx, taskId);
    if (current.stage === "cancelled") throw new AppError(409, "It is cancelled. Restore it first");
    if (current.status === "on_hold") throw new AppError(409, "Take it off hold first");
    if (values.version !== current.version) {
      throw new AppError(409, "This is no longer the current version. Reload and look again");
    }
    const [version] = await tx
      .select({ id: taskVersions.id })
      .from(taskVersions)
      .where(
        and(
          eq(taskVersions.taskId, current.id),
          eq(taskVersions.number, current.version),
        ),
      );
    const events = (await currentVersionEvents(tx, [current.id])).get(current.id) ?? [];
    const state = reviewState(current.status, events);

    if (["approve", "return", "client_withdraw"].includes(values.action)) {
      const [project] = await tx
        .select({ pmId: projects.pmId })
        .from(projects)
        .where(eq(projects.id, current.projectId));
      if (!canReview(actor, project.pmId)) {
        throw new AppError(403, "Only the project's PM or an admin can approve, return or withdraw");
      }
    }

    let kind: ReviewKind;
    // Where the task goes, and what else about it changes.
    let stage: TaskStage | undefined;
    let next: Partial<Pick<ClientWorkRow, "waitingSince" | "dueDate" | "clientNextStep">> = {};
    let decision: {
      comment?: string | null;
      checks?: CoverChecks;
      overrideReason?: string | null;
      channel?: DecisionChannel;
      saidAt?: Date;
      before?: BeforeDecision;
    } = {};
    let remark = "";
    const today = dateIn(businessTimeZone(), new Date());
    const withTeam = {
      waitingSince: current.waitingOn === "team" ? current.waitingSince : today,
    };

    switch (values.action) {
      case "submit":
        if (events.some((k) => k !== "submitted")) {
          throw new AppError(409, "This version already has a decision. Start a new version");
        }
        if (state === "awaiting_review") throw new AppError(409, "It is already awaiting review");
        if (current.status === "with_client" || current.status === "approved") {
          throw new AppError(409, "This version is already with the client or approved");
        }
        kind = "submitted";
        stage = "review";
        next = withTeam;
        break;
      case "approve": {
        if (state !== "awaiting_review") throw new AppError(409, "It is not awaiting review");
        kind = "approved";
        decision = { comment: values.comment };
        if (current.type === "cover") {
          const { failed, ...verdict } = coverVerdict(values.checks, values.overrideReason);
          decision = { ...decision, ...verdict };
          if (failed > 0) remark = `, with ${failed} cover check${failed === 1 ? "" : "s"} not passed`;
        }
        break;
      }
      case "return":
        // Also how an approval is withdrawn before anything has been sent.
        if (state !== "awaiting_review" && state !== "ready_to_send") {
          throw new AppError(409, "There is nothing awaiting review or sending");
        }
        kind = "returned";
        decision = { comment: values.comment };
        stage = "in_progress";
        next = withTeam;
        break;
      case "send":
        if (state !== "ready_to_send") {
          throw new AppError(409, "It needs internal approval before it can be sent");
        }
        kind = "sent_to_client";
        // The date and next step now describe the client's turn, not ours.
        stage = "waiting";
        next = {
          waitingSince: today,
          dueDate: values.dueDate ?? null,
          clientNextStep: values.clientNextStep ?? null,
        };
        break;
      case "client_approve":
      case "client_changes": {
        // Includes work that was with the client before review existed.
        if (current.status !== "with_client") {
          throw new AppError(409, "A client decision can be recorded only while it is with them");
        }
        const saidAt = values.saidAt ?? new Date();
        const { waitingSince, dueDate, clientNextStep } = current;
        decision = {
          comment: values.comment,
          channel: values.channel,
          saidAt,
          before: { waitingSince, dueDate, clientNextStep },
        };
        const channel = DECISION_CHANNEL_LABELS[values.channel].toLowerCase();
        remark = `, by ${channel} on ${formatDate(dateIn(businessTimeZone(), saidAt))}`;
        if (values.action === "client_approve") {
          kind = "client_approved";
          // Nobody has a next move, and the old date and next step are spent.
          stage = "completed";
          next = { waitingSince: null, dueDate: null, clientNextStep: null };
        } else {
          kind = "client_changes_requested";
          stage = "in_progress";
          next = {
            waitingSince: today,
            dueDate: values.dueDate ?? null,
            clientNextStep: values.clientNextStep ?? null,
          };
        }
        break;
      }
      case "client_withdraw": {
        const history = await tx
          .select({ kind: versionEvents.kind, before: versionEvents.before })
          .from(versionEvents)
          .where(eq(versionEvents.versionId, version.id))
          .orderBy(asc(versionEvents.sequence));
        const standing = effective(history, (e) => e.kind).findLast((e) => isClientDecision(e.kind));
        if (!standing?.before) throw new AppError(409, "There is no client decision to withdraw");
        kind = "client_decision_withdrawn";
        decision = { comment: values.comment };
        stage = "waiting";
        const { waitingSince, dueDate, clientNextStep } = standing.before;
        next = { waitingSince, dueDate, clientNextStep };
        break;
      }
    }

    const [event] = await tx
      .insert(versionEvents)
      .values({ versionId: version.id, kind, actorId: actor.id, ...decision })
      .returning({ id: versionEvents.id });
    if (values.action === "client_changes") {
      // One response is one round; each line of it is a change to tick off.
      const lines = values.comment.split("\n").map((line) => line.trim()).filter(Boolean);
      await tx
        .insert(revisionItems)
        .values(lines.map((description) => ({ eventId: event.id, description })));
    }
    // The record says what the task now reads as, with this event counted.
    const after: Partial<ClientWorkRow> = {
      ...(stage && {
        status: clientStatus(stage, [...events, kind]),
        waitingOn: whoseMove(stage),
      }),
      ...next,
    };
    const fields = Object.keys(after) as (keyof ClientWorkRow)[];
    const changes = diff<ClientWorkRow>("task", current.id, current, after, fields);
    if (stage) {
      await tx
        .update(tasks)
        .set({ ...next, stage, resumeStage: null })
        .where(eq(tasks.id, current.id));
    }
    if (stage === "completed") await announceCompleted(tx, asAccountManager(actor), current);
    const moved = changes.length > 0 ? `. ${await describeChanges(tx, changes)}` : "";
    await recordChange(
      tx,
      actor,
      current.projectId,
      `${workTitle(current)}: ${REVIEW_KIND_LABELS[kind]}${remark}${moved}`,
      changes.length > 0 ? changes : undefined,
    );
    return getClientWork(tx, current.id);
  });
}

/** What this person can act on: versions to approve, and approved ones still to send. */
export async function listReviewQueue(db: Db, staff: StaffDto): Promise<ReviewQueueItem[]> {
  const found = await db
    .select({ task: tasks, bookTitle: projects.bookTitle, pmId: projects.pmId })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(
      and(
        eq(tasks.stage, "review"),
        isClientWork,
        inArray(projects.state, ["active", "on_hold"]),
      ),
    );
  const rows = found.map(({ task, ...rest }) => ({ work: asClientWork(task), ...rest }));
  const mine = rows.filter((row) => canReview(staff, row.pmId));
  const events = await currentVersionEvents(
    db,
    mine.map((row) => row.work.id),
  );
  return mine
    .flatMap(({ work: d, bookTitle }) => {
      const state = reviewState(d.status, events.get(d.id));
      if (state !== "awaiting_review" && state !== "ready_to_send") return [];
      return [
        {
          taskId: d.id,
          projectId: d.projectId,
          bookTitle,
          title: workTitle(d),
          state,
          dueDate: d.dueDate,
        },
      ];
    })
    .sort(compareUrgency);
}
