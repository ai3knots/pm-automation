// A client-facing task: how its stage and review history read, and what moving it
// means. Internal tasks follow task-board.ts alone. The server and the screens
// use the same rules, so that no way of moving a card gets round a gate.
import type { ClientStatus, ReviewKind, ReviewState, WaitingOn } from "./domain";
import { isAdmin, managesAccounts, type StaffRole } from "./roles";
import { TASK_STAGE_LABELS, type TaskStage } from "./task-board";

export const isClientDecision = (kind: ReviewKind) =>
  kind === "client_approved" || kind === "client_changes_requested";

/** The history that still counts: a withdrawal cancels the client decision before it. */
export function effective<T>(events: T[], kindOf: (event: T) => ReviewKind) {
  const standing: T[] = [];
  for (const event of events) {
    if (kindOf(event) !== "client_decision_withdrawn") {
      standing.push(event);
      continue;
    }
    const last = standing.findLastIndex((e) => isClientDecision(kindOf(e)));
    if (last >= 0) standing.splice(last, 1);
  }
  return standing;
}

export type { ClientStatus };

/** Paused or dropped. The task remembers the stage it left, to go back to. */
const isSetAside = (stage: TaskStage) => stage === "on_hold" || stage === "cancelled";

/** What to remember when a task moves: where it was, if it is now set aside. */
export function resumeStageAfter(from: TaskStage, to: TaskStage, remembered: TaskStage | null) {
  if (!isSetAside(to)) return null;
  return isSetAside(from) ? remembered : from;
}

/**
 * The status a client would be told. `events` are those on the current version,
 * oldest first. A cancelled task reads as it did before it was cancelled.
 */
export function clientStatus(
  stage: TaskStage,
  events: ReviewKind[] = [],
  resumeStage: TaskStage | null = null,
): ClientStatus {
  const standing = effective(events, (kind) => kind);
  switch (stage) {
    case "todo":
      return "not_started";
    case "in_progress":
      return standing.at(-1) === "client_changes_requested" ? "changes_requested" : "in_progress";
    case "review":
      return "internal_review";
    case "waiting":
      // Waiting for something towards their changes, such as new photos.
      if (standing.at(-1) === "client_changes_requested") return "changes_requested";
      // Without a send, we are waiting for something from them, such as a file.
      return standing.includes("sent_to_client") && !standing.some(isClientDecision)
        ? "with_client"
        : "in_progress";
    case "completed":
      return "approved";
    case "on_hold":
      return "on_hold";
    case "cancelled":
      return clientStatus(resumeStage ?? "in_progress", events);
  }
}

/** Who has the next move. It follows from the stage and is never typed in. */
export function whoseMove(stage: TaskStage): WaitingOn {
  if (stage === "waiting") return "client";
  return stage === "completed" || isSetAside(stage) ? "nobody" : "team";
}

export type ClientCard = {
  stage: TaskStage;
  resumeStage: TaskStage | null;
  /** Where the current version stands, as `reviewState` reads it. */
  review: ReviewState | null;
  /** Whether the current version can still go in for review. */
  canSubmit: boolean;
};

export type ClientViewer = {
  /** Account management. */
  manages: boolean;
  /** The project's PM or an admin. */
  reviews: boolean;
  /** The task's owner or one of its members. */
  works: boolean;
};

/** Internal approval comes from the project's PM or an admin. */
export function canReview(viewer: { id: string; role: StaffRole }, pmId: string | null) {
  return isAdmin(viewer.role) || (viewer.id === pmId && managesAccounts(viewer.role));
}

/** What this person is to one client-facing task. */
export function clientViewer(
  viewer: { id: string; role: StaffRole },
  card: { ownerId: string; members: { id: string }[]; client: { pmId: string | null } },
): ClientViewer {
  return {
    manages: managesAccounts(viewer.role),
    reviews: canReview(viewer, card.client.pmId),
    works: card.ownerId === viewer.id || card.members.some((member) => member.id === viewer.id),
  };
}

export type ClientForm =
  | "return"
  | "send"
  | "client_approve"
  | "client_changes"
  | "new_version"
  | "withdraw_decision"
  | "ask_client";

export type ClientMove =
  /** A stage change with nothing else to record. */
  | { kind: "save" }
  | { kind: "submit" }
  | { kind: "form"; form: ClientForm }
  | { kind: "refused"; reason: string };

const SAVE: ClientMove = { kind: "save" };
const refused = (reason: string): ClientMove => ({ kind: "refused", reason });

const PEOPLE = "Only the task’s owner, its members or an account manager can move it";
const MANAGER = "Only an account manager can do this";
const REVIEWER = "Only the project’s PM or an admin can do this";
const NOT_SENT = "The client has to have it first";

/** What moving a client-facing task to another stage would do. */
export function clientMove(card: ClientCard, viewer: ClientViewer, to: TaskStage): ClientMove {
  const { stage, review, canSubmit } = card;
  if (to === stage) return refused(`Already in ${TASK_STAGE_LABELS[to]}`);
  if (!viewer.manages && !viewer.works) return refused(PEOPLE);

  const byManager = (move: ClientMove) => (viewer.manages ? move : refused(MANAGER));
  const byReviewer = (move: ClientMove) => (viewer.reviews ? move : refused(REVIEWER));
  const form = (name: ClientForm): ClientMove => ({ kind: "form", form: name });
  const submit = (): ClientMove => {
    if (canSubmit) return { kind: "submit" };
    return refused(
      review === "returned"
        ? "It was returned. Start a new version first"
        : "This version already has a decision. Start a new version",
    );
  };

  if (isSetAside(stage)) {
    if (isSetAside(to)) return byManager(SAVE);
    const back = card.resumeStage ?? "in_progress";
    // Work that has not left the team can be picked up in either of its two stages.
    const either = (s: TaskStage) => s === "todo" || s === "in_progress";
    if (to === back || (either(back) && either(to) && review !== "client_changes")) {
      return byManager(SAVE);
    }
    return refused(`Move it back to ${TASK_STAGE_LABELS[back]} first`);
  }
  if (to === "cancelled") return byManager(SAVE);
  if (to === "on_hold") {
    return stage === "completed"
      ? refused("It is approved. Withdraw the approval or start a new version")
      : byManager(SAVE);
  }

  switch (stage) {
    case "todo":
    case "in_progress":
      if (review === "client_changes") {
        // Such as photos they promised for the changes.
        if (to === "waiting") return byManager(form("ask_client"));
        if (to === "completed") {
          return refused("Withdraw the change request, then record the approval");
        }
        return refused("The client asked for changes. Start a new version");
      }
      if (to === "todo" || to === "in_progress") return SAVE;
      if (to === "review") return submit();
      // Only to ask for something. Work is sent from review.
      if (to === "waiting") return byManager(form("ask_client"));
      return refused(NOT_SENT);

    case "review":
      if (to === "in_progress") {
        // Records from before review existed have nothing to return.
        return review === null ? byManager(SAVE) : byReviewer(form("return"));
      }
      if (to === "waiting") {
        return review === "ready_to_send"
          ? byManager(form("send"))
          : refused("It needs internal approval first");
      }
      if (to === "todo") return refused("Return it to In Progress instead");
      return refused(NOT_SENT);

    case "waiting":
      if (review === "sent") {
        if (to === "completed") return byManager(form("client_approve"));
        if (to === "in_progress") return byManager(form("client_changes"));
        return refused("It is with the client. Record their answer first");
      }
      // We asked for something; once it is here, work carries on.
      if (review === "client_changes") {
        if (to === "in_progress") return SAVE;
        if (to === "completed") {
          return refused("Withdraw the change request, then record the approval");
        }
        return refused("The client asked for changes. Start a new version");
      }
      if (to === "todo" || to === "in_progress") return SAVE;
      if (to === "review") return submit();
      return refused(NOT_SENT);

    case "completed":
      if (to === "in_progress") return byManager(form("new_version"));
      if (to === "waiting") {
        return review === "client_approved"
          ? byReviewer(form("withdraw_decision"))
          : refused("No client decision is recorded to withdraw");
      }
      return refused("Start a new version instead");
  }
}
