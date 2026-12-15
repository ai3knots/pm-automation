import { Badge } from "@/components/ui/badge";
import type { TaskDto } from "@/lib/domain";

/** Marks client-facing work on a board or card header. */
export function ClientBadges({ card }: { card: Pick<TaskDto, "client"> }) {
  if (!card.client) return null;
  return <Badge variant="outline">Client</Badge>;
}
