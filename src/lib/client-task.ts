// A client-facing task: how its stage reads, and who may move it where.
// Internal tasks follow task-board.ts alone. The server and the screens use
// the same rules, so that no way of moving a card gets round a gate.
import type { ClientStatus, WaitingOn } from "./domain";
import { type Actor, can } from "./rbac";
import { isAdmin, managesAccounts, type StaffRole } from "./roles";
import { TASK_STAGE_LABELS, type TaskStage } from "./task-board";

type Viewer = Actor | { id: string; role: StaffRole };

function isActor(viewer: Viewer): viewer is Actor {
  return "permissions" in viewer && viewer.permissions !== undefined && "traits" in viewer && viewer.traits !== undefined;
}

export type { ClientStatus };

/** The status a client would be told, mapped directly from the card's stage. */
export function clientStatus(stage: TaskStage): ClientStatus {
  switch (stage) {
    case "onboarded":
    case "todo":
      return "not_started";
    case "in_progress":
      return "in_progress";
    case "review":
      return "internal_review";
    case "revisions":
      return "revising";
    case "ready":
      return "ready_to_send";
    case "waiting":
      return "with_client";
    case "completed":
      return "approved";
    case "published":
      return "published";
    case "on_hold":
    case "cancelled":
      return "on_hold";
  }
}

/** Who has the next move. It follows from the stage and is never typed in. */
export function whoseMove(stage: TaskStage): WaitingOn {
  if (stage === "waiting") return "client";
  if (stage === "completed" || stage === "on_hold" || stage === "cancelled" || stage === "published") return "nobody";
  return "team";
}

/** Internal approval comes from the project's PM, a reviewer, or an admin. */
export function canReview(viewer: Viewer, pmId: string | null) {
  if (isActor(viewer)) {
    return (
      viewer.traits.isSystemAdmin ||
      can(viewer, "projects.review", "all") ||
      (viewer.id === pmId && can(viewer, "projects.review"))
    );
  }
  return isAdmin(viewer.role) || (viewer.id === pmId && managesAccounts(viewer.role));
}

/** Stages that only account management may move client-facing work into or out of. */
export const CLIENT_MANAGED_STAGES: readonly TaskStage[] = [
  "waiting",
  "ready",
  "completed",
  "on_hold",
  "cancelled",
  "published",
];

/**
 * Why this person cannot move this client-facing card there, or null if they can.
 * Account management can move client work freely across all stages; owners and
 * members can move freely among To Do, In Progress and QA / Review Internal.
 */
export function clientMoveRefusal(
  viewer: Viewer,
  card: { ownerId: string; members: { id: string }[]; stage: TaskStage },
  to: TaskStage,
): string | null {
  if (to === card.stage) return `Already in ${TASK_STAGE_LABELS[to]}`;
  const isAm = isActor(viewer) ? can(viewer, "client_comms.write") : managesAccounts(viewer.role);
  if (isAm) return null;
  if (
    isActor(viewer) &&
    can(viewer, "projects.review") &&
    !CLIENT_MANAGED_STAGES.includes(to) &&
    !CLIENT_MANAGED_STAGES.includes(card.stage)
  ) {
    return null;
  }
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
