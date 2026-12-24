// The thing clients most often ask about: what is holding the book up.
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { Section } from "@/components/layout/section";
import { Facts } from "@/components/plans/plan-facts";
import { Button } from "@/components/ui/button";
import { WaitingOn } from "@/components/waiting-on";
import { type ClientSafeWorkDto, workTitle } from "@/lib/domain";
import { cn } from "@/lib/utils";

export function Bottleneck({
  bottleneck,
  others,
  className,
}: {
  bottleneck: ClientSafeWorkDto | null;
  others: number;
  className?: string;
}) {
  // The edge says whose move it is; red only when it is late.
  const edge = !bottleneck
    ? "border-t-idle"
    : bottleneck.overdue
      ? "border-t-destructive"
      : bottleneck.waitingOn === "client"
        ? "border-t-theirs"
        : "border-t-ours";
  return (
    <Section title="Current bottleneck" className={cn("border-t-4 sm:pt-4", edge, className)}>
      {bottleneck ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 font-heading text-xl font-semibold wrap-anywhere">
              {workTitle(bottleneck)}
            </p>
            <Button asChild size="sm">
              <Link
                href={`/projects/${bottleneck.projectId}/tasks/${bottleneck.id}`}
                aria-label={`Open ${workTitle(bottleneck)}`}
              >
                Open
              </Link>
            </Button>
          </div>
          <Facts
            items={[
              ["Waiting on", <WaitingOn key="w" item={bottleneck} />],
              ["Due", <DueDate key="d" date={bottleneck.dueDate} overdue={bottleneck.overdue} />],
              ["Client next step", bottleneck.clientNextStep ?? "Not set"],
            ]}
          />
          {others > 0 && (
            <p className="text-sm text-muted-foreground">
              {others} more waiting, listed under Client work.
            </p>
          )}
        </>
      ) : (
        <p className="text-muted-foreground">No client work is waiting on anyone.</p>
      )}
    </Section>
  );
}
