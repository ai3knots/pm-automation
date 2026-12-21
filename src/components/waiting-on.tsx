import { formatDate } from "@/lib/dates";
import { type ClientSafeWorkDto, type WaitingOn as Who, WAITING_ON_LABELS } from "@/lib/domain";
import { cn } from "@/lib/utils";

const DOT: Record<Who, string> = { team: "bg-ours", client: "bg-theirs", nobody: "bg-idle" };

/** Who has the next move, and since when: in review, with the client, or with the team. */
export function WaitingOn({
  item,
}: {
  item: Pick<ClientSafeWorkDto, "waitingOn" | "ownerName" | "waitingSince"> &
    Partial<Pick<ClientSafeWorkDto, "status">>;
}) {
  const since =
    item.status === "internal_review"
      ? "In review since"
      : item.status === "ready_to_send"
        ? "Ready since"
        : item.waitingOn === "client"
          ? "Their move since"
          : "Since";
  const dot = (
    <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[item.waitingOn])} />
  );
  return (
    <span className="inline-flex min-w-0 items-start gap-2">
      {dot}
      {item.waitingOn === "nobody" ? (
        <span>Nobody</span>
      ) : (
        <span className="grid min-w-0">
          <span className="wrap-anywhere">
            {WAITING_ON_LABELS[item.waitingOn]}: {item.ownerName ?? "no one assigned"}
          </span>
          <span className="text-xs text-muted-foreground">
            {item.waitingSince ? `${since} ${formatDate(item.waitingSince)}` : "start date not recorded"}
          </span>
        </span>
      )}
    </span>
  );
}
