// What a version's history and a deliverable's status mean for the screen.
import type { Tone } from "@/components/status";
import type { ReviewEventDto, StaffDeliverableDto, VersionDto } from "@/lib/domain";

/** The path every version walks before it is finished. */
export function versionPath({ status, review }: Pick<StaffDeliverableDto, "status" | "review">) {
  const steps = ["Draft", "Internal review", "Approved", "With client", "Done"];
  const at = (current: number, tone: Tone) => ({ steps, current, tone });
  switch (status) {
    case "approved":
      return at(4, "done");
    case "with_client":
      return at(3, "theirs");
    case "changes_requested":
      steps[3] = "Changes requested";
      return at(3, "ours");
    case "internal_review":
      return at(review === "ready_to_send" ? 2 : 1, "ours");
    case "in_progress":
      return at(0, "ours");
    case "not_started":
    case "on_hold":
      return at(0, "idle");
  }
}

/**
 * An internal decision was made and the work was then moved out of review by hand.
 * A decided version cannot be submitted again.
 */
export function approvalLapsed(
  { status, review }: Pick<StaffDeliverableDto, "status" | "review">,
  version: Pick<VersionDto, "fixed"> | undefined,
) {
  return (
    review === "lapsed" &&
    status !== "with_client" &&
    status !== "approved" &&
    version?.fixed === true
  );
}

/** Whether a new version is the next step, so the panel offers it and the header does not. */
export function startsNewVersionHere(
  deliverable: Pick<StaffDeliverableDto, "status" | "review">,
  version: Pick<VersionDto, "fixed"> | undefined,
) {
  const { review } = deliverable;
  return review === "returned" || review === "client_changes" || approvalLapsed(deliverable, version);
}

/** The latest thing that still counts: a withdrawal cancels the client decision before it. */
export function latestStanding(events: ReviewEventDto[]) {
  const standing: ReviewEventDto[] = [];
  for (const event of events) {
    if (event.kind !== "client_decision_withdrawn") {
      standing.push(event);
      continue;
    }
    const last = standing.findLastIndex(
      (e) => e.kind === "client_approved" || e.kind === "client_changes_requested",
    );
    if (last >= 0) standing.splice(last, 1);
  }
  return standing.at(-1);
}
