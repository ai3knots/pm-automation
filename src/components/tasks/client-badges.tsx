import { ReviewStateBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import type { ReviewState, TaskDto } from "@/lib/domain";
import type { TaskStage } from "@/lib/task-board";

/** The stage in which each standing of a version is worth saying. */
const SAID_IN: Partial<Record<ReviewState, TaskStage>> = {
  awaiting_review: "review",
  ready_to_send: "review",
  returned: "in_progress",
  client_changes: "in_progress",
};

/** Marks client work, and where its version stands when the stage does not say. */
export function ClientBadges({ card }: { card: Pick<TaskDto, "client" | "stage"> }) {
  if (!card.client) return null;
  const { review, version } = card.client;
  return (
    <>
      <Badge variant="outline">Client, v{version}</Badge>
      {review && SAID_IN[review] === card.stage && <ReviewStateBadge state={review} />}
    </>
  );
}
