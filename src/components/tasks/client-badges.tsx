import { Badge } from "@/components/ui/badge";
import type { TaskDto } from "@/lib/domain";

/** Marks client-facing work on a board or card header, and a form it is still waiting on. */
export function ClientBadges({
  card,
}: {
  card: Pick<TaskDto, "client"> & { formWait?: string | null };
}) {
  if (!card.client) return null;
  return (
    <>
      <Badge variant="outline">Client</Badge>
      {card.formWait && <Badge variant="outline">{card.formWait}</Badge>}
    </>
  );
}
