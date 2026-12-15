// A client-facing task: how its stage reads, and who may move it where.
// Internal tasks follow task-board.ts alone. The server and the screens use
// the same rules, so that no way of moving a card gets round a gate.
import type { ClientStatus, WaitingOn } from "./domain";
import { isAdmin, managesAccounts, type StaffRole } from "./roles";
import { TASK_STAGE_LABELS, type TaskStage } from "./task-board";

export type { ClientStatus };

/** The status a client would be told, mapped directly from the card's stage. */
export function clientStatus(stage: TaskStage): ClientStatus {
  switch (stage) {
    case "todo":
      return "not_started";
    case "in_progress":
      return "in_progress";
    case "review":
      return "internal_review";
    case "waiting":
      return "with_client";
    case "completed":
      return "approved";
    case "on_hold":
    case "cancelled":
      return "on_hold";
  }
}

/** Who has the next move. It follows from the stage and is never typed in. */
export function whoseMove(stage: TaskStage): WaitingOn {
  if (stage === "waiting") return "client";
  if (stage === "completed" || stage === "on_hold" || stage === "cancelled") return "nobody";
  return "team";
}

/** Internal approval comes from the project's PM or an admin. */
export function canReview(viewer: { id: string; role: StaffRole }, pmId: string | null) {
  return isAdmin(viewer.role) || (viewer.id === pmId && managesAccounts(viewer.role));
}

/** Stages that only account management may move client-facing work into or out of. */
export const CLIENT_MANAGED_STAGES: readonly TaskStage[] = [
  "waiting",
  "completed",
  "on_hold",
  "cancelled",
];

/**
 * Why this person cannot move this client-facing card there, or null if they can.
 * Account management can move client work freely across all stages; owners and
 * members can move freely among To Do, In Progress and QA / Review Internal.
 */
export function clientMoveRefusal(
  viewer: { id: string; role: StaffRole },
  card: { ownerId: string; members: { id: string }[]; stage: TaskStage },
  to: TaskStage,
): string | null {
  if (to === card.stage) return `Already in ${TASK_STAGE_LABELS[to]}`;
  if (managesAccounts(viewer.role)) return null;
  if (card.ownerId !== viewer.id && !card.members.some((member) => member.id === viewer.id)) {
    return "Only the task’s owner, its members or an account manager can move it";
  }
  if (CLIENT_MANAGED_STAGES.includes(to)) {
    return `Only account management can move client work to ${TASK_STAGE_LABELS[to]}`;
  }
  if (CLIENT_MANAGED_STAGES.includes(card.stage)) {
    return `Only account management can move client work out of ${TASK_STAGE_LABELS[card.stage]}`;
  }
  return null;
}
