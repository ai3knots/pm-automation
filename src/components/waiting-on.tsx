import { formatDate } from "@/lib/dates";
import { type DeliverableDto, WAITING_ON_LABELS } from "@/lib/domain";

/** Who has the next move, and since when. */
export function WaitingOn({
  item,
}: {
  item: Pick<DeliverableDto, "waitingOn" | "ownerName" | "waitingSince">;
}) {
  if (item.waitingOn === "nobody") return <span>Nobody</span>;
  return (
    <span className="grid">
      <span>
        {WAITING_ON_LABELS[item.waitingOn]}: {item.ownerName ?? "no one assigned"}
      </span>
      <span className="text-xs text-muted-foreground">
        {item.waitingSince ? `since ${formatDate(item.waitingSince)}` : "start date not recorded"}
      </span>
    </span>
  );
}
