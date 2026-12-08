// The boards: what a card carries, and what dragging one to another column means.
// A drag never gets round a rule. It either saves a change that was already
// allowed, or opens the same form as the button, or is refused with the reason.
// The server still decides; this only avoids offering what it would turn down.
import {
  DELIVERABLE_STATUS_LABELS,
  type DeliverableStatus,
  type ProjectDto,
  type StaffDeliverableDto,
} from "./domain";
import type { ProjectHealthSummary } from "./health";

export type BoardProjectDto = {
  project: ProjectDto;
  /** The most urgent thing someone is waiting on. */
  bottleneck: StaffDeliverableDto | null;
  /** How many deliverables someone is waiting on. */
  waiting: number;
  overdue: number;
  health: ProjectHealthSummary;
};

export type BoardDeliverableDto = {
  deliverable: StaffDeliverableDto;
  bookTitle: string;
  /** Whether this person may approve, return and withdraw on it. */
  canReview: boolean;
  /** Whether the current version can still go in for review. */
  canSubmit: boolean;
};

export type BoardForm =
  | "return"
  | "send"
  | "client_approve"
  | "client_changes"
  | "new_version"
  | "withdraw_decision";

export type Move =
  | { kind: "save"; status: "not_started" | "in_progress" | "on_hold" }
  | { kind: "submit" }
  | { kind: "form"; form: BoardForm }
  | { kind: "refused"; reason: string };

const refused = (reason: string): Move => ({ kind: "refused", reason });
const opens = (form: BoardForm): Move => ({ kind: "form", form });
const REVIEWER = "Only the project’s PM or an admin can do this";

/** What moving this card to a different column would do. */
export function deliverableMove(card: BoardDeliverableDto, to: DeliverableStatus): Move {
  const { status, review } = card.deliverable;
  if (to === status) return refused(`Already in ${DELIVERABLE_STATUS_LABELS[to]}`);

  switch (status) {
    case "on_hold":
      if (to === "not_started" || to === "in_progress") return { kind: "save", status: to };
      return refused("Take it off hold first");

    case "not_started":
    case "in_progress":
      if (to === "not_started" || to === "in_progress" || to === "on_hold") {
        return { kind: "save", status: to };
      }
      if (to === "internal_review") {
        if (card.canSubmit) return { kind: "submit" };
        return refused(
          review === "returned"
            ? "It was returned. Start a new version first"
            : "This version already has a decision. Start a new version",
        );
      }
      return refused(
        to === "with_client"
          ? "It goes through internal review first"
          : "The client has to have it first",
      );

    case "internal_review":
      if (to === "on_hold") return refused("Return it to In progress first");
      if (to === "in_progress") {
        // Records from before review existed have nothing to return.
        if (review === null) return { kind: "save", status: to };
        return card.canReview ? opens("return") : refused(REVIEWER);
      }
      if (to === "with_client") {
        return review === "ready_to_send" ? opens("send") : refused("It needs internal approval first");
      }
      if (to === "not_started") return refused("Return it to In progress instead");
      return refused("The client has to have it first");

    case "with_client":
      if (to === "on_hold") return refused("It is with the client. Record their answer first");
      if (to === "approved") return opens("client_approve");
      if (to === "changes_requested") return opens("client_changes");
      return refused("It is with the client. Record their answer first");

    case "changes_requested":
    case "approved":
      if (to === "in_progress") return opens("new_version");
      if (to === "with_client") {
        if (review !== "client_approved" && review !== "client_changes") {
          return refused("No client decision is recorded to withdraw");
        }
        return card.canReview ? opens("withdraw_decision") : refused(REVIEWER);
      }
      if (to === "not_started" || to === "internal_review" || to === "on_hold") {
        return refused("Start a new version instead");
      }
      return refused(
        to === "approved"
          ? "Withdraw the change request, then record the approval"
          : "Withdraw the approval, then record the change request",
      );
  }
}
