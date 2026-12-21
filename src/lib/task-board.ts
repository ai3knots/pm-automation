// Task cards: their stages, and who may do what with one. The server decides with
// these rules; the screens use the same ones, so as not to offer what it refuses.
// A card is work for staff, or a piece of client work, whose moves follow the
// stricter rules in client-task.ts.
import { type Actor, can, scopeOf } from "./rbac";
import { departmentsLedBy, managesAccounts, type StaffRole } from "./roles";

export const TASK_STAGES = [
  "onboarded",
  "todo",
  "in_progress",
  "review",
  "revisions",
  "waiting",
  "ready",
  "completed",
  "on_hold",
  "cancelled",
  "published",
] as const;
export type TaskStage = (typeof TASK_STAGES)[number];

export const TASK_STAGE_LABELS: Record<TaskStage, string> = {
  onboarded: "Project Onboarded",
  todo: "To Do",
  in_progress: "In Progress",
  review: "QA / Review",
  revisions: "Revisions",
  waiting: "Waiting for Feedback",
  ready: "Ready for Client",
  completed: "Completed",
  on_hold: "On Hold",
  cancelled: "Cancelled",
  published: "Published",
};

export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

/** Finished one way or the other. Only managers and the owner put a card here, or take it out. */
export const CLOSED_STAGES: readonly TaskStage[] = ["completed", "cancelled", "published"];
export const isClosedStage = (stage: TaskStage) => CLOSED_STAGES.includes(stage);

/**
 * Nobody has started it. A card the CRM made when the project was onboarded waits in Project
 * Onboarded until the PM triages it into To Do. The AI treats both as not started.
 */
export const UNSTARTED_STAGES: readonly TaskStage[] = ["onboarded", "todo"];
export const isUnstartedStage = (stage: TaskStage) => UNSTARTED_STAGES.includes(stage);

/** Stages where the card is still open work or waiting on someone, as opposed to closed or paused. */
export const OPEN_STAGES: readonly TaskStage[] = [
  "onboarded",
  "todo",
  "in_progress",
  "review",
  "revisions",
  "waiting",
  "ready",
  "on_hold",
];

type Viewer = Actor | { id: string; role: StaffRole };
type People = { ownerId: string; members: { id: string }[] };

function isActor(viewer: Viewer): viewer is Actor {
  return "permissions" in viewer && viewer.permissions !== undefined && "traits" in viewer && viewer.traits !== undefined;
}

function managesAccountsViewer(viewer: Viewer): boolean {
  return isActor(viewer) ? can(viewer, "client_comms.write") : managesAccounts(viewer.role);
}

function isDeptHeadViewer(viewer: Viewer): boolean {
  if (isActor(viewer)) {
    return !managesAccountsViewer(viewer) && can(viewer, "tasks.manage", "downline");
  }
  return departmentsLedBy(viewer.role).length > 0;
}

export const isDepartmentHead = (role: StaffRole) => departmentsLedBy(role).length > 0;

/** A department head makes cards only on projects they are already on, and owns them. */
export function canCreateCard(viewer: Viewer, onProject: boolean) {
  if (isActor(viewer)) {
    if (managesAccountsViewer(viewer)) return true;
    const createScope = scopeOf(viewer, "tasks.create");
    if (!createScope) return false;
    return createScope === "all" || onProject;
  }
  return managesAccounts(viewer.role) || (isDepartmentHead(viewer.role) && onProject);
}

/** Name, description, estimate, priority, dates and what it is part of. */
export function canEditCard(viewer: Viewer, card: Pick<People, "ownerId">) {
  return managesAccountsViewer(viewer) || (isDeptHeadViewer(viewer) && card.ownerId === viewer.id);
}

export const canChangeOwner = (viewer: Viewer) => managesAccountsViewer(viewer);

export const canArchiveCard = (viewer: Viewer, card: Pick<People, "ownerId">) =>
  managesAccountsViewer(viewer) || (isDeptHeadViewer(viewer) && card.ownerId === viewer.id);

/** Whether this person may add people to a card at all, or take them off it. */
export const canChangeMembers = canEditCard;

/** A head adds and removes only the people who report to them. */
export function canChangeMember(
  viewer: Viewer,
  card: Pick<People, "ownerId">,
  person: { reportsToId: string | null },
) {
  if (managesAccountsViewer(viewer)) return true;
  return canChangeMembers(viewer, card) && person.reportsToId === viewer.id;
}

/** Why this person cannot move this card there, or null if they can. */
export function moveRefusal(
  viewer: Viewer,
  card: People & { stage: TaskStage },
  to: TaskStage,
): string | null {
  if (to === card.stage) return `Already in ${TASK_STAGE_LABELS[to]}`;
  if (managesAccountsViewer(viewer) || card.ownerId === viewer.id) return null;
  if (isActor(viewer) && can(viewer, "projects.review") && (card.stage === "review" || to === "completed")) {
    return null;
  }
  if (!card.members.some((member) => member.id === viewer.id)) {
    return "Only the card’s owner, its members or an account manager can move it";
  }
  if (isClosedStage(to)) {
    return `Only the owner or an account manager can mark it ${TASK_STAGE_LABELS[to]}`;
  }
  if (isClosedStage(card.stage)) {
    return "Only the owner or an account manager can reopen it";
  }
  return null;
}
