// The two things clients most often ask about: what is holding the book up, and
// what their package includes.
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { Section } from "@/components/layout/section";
import { NextSteps } from "@/components/next-steps";
import { describePlatforms, describeTerm, Facts, Inclusions } from "@/components/plans/plan-facts";
import { PurchaseStatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { WaitingOn } from "@/components/waiting-on";
import {
  type DeliverableDto,
  deliverableTitle,
  describeRevisions,
  type StaffDeliverableDto,
  type StatusProjectDto,
} from "@/lib/domain";
import type { PackagePlanDto } from "@/lib/intake-types";
import { cn } from "@/lib/utils";

export function Bottleneck({
  bottleneck,
  internalNextStep,
  others,
  className,
}: {
  bottleneck: DeliverableDto | null;
  internalNextStep: StaffDeliverableDto["internalNextStep"];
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
              {deliverableTitle(bottleneck)}
            </p>
            <Button asChild size="sm">
              <Link
                href={`/projects/${bottleneck.projectId}/deliverables/${bottleneck.id}`}
                aria-label={`Open ${deliverableTitle(bottleneck)}`}
              >
                Open
              </Link>
            </Button>
          </div>
          <Facts
            items={[
              ["Waiting on", <WaitingOn key="w" item={bottleneck} />],
              ["Due", <DueDate key="d" date={bottleneck.dueDate} overdue={bottleneck.overdue} />],
              [
                "Next step",
                <NextSteps key="n" client={bottleneck.clientNextStep} internal={internalNextStep} />,
              ],
            ]}
          />
          {others > 0 && (
            <p className="text-sm text-muted-foreground">
              {others} more waiting, listed under Deliverables.
            </p>
          )}
        </>
      ) : (
        <p className="text-muted-foreground">No deliverable is waiting on anyone.</p>
      )}
    </Section>
  );
}

/** Purchased plans are the package. Hand-entered details show only while there are none. */
export function PackageSummary({
  project,
  plans,
}: {
  project: StatusProjectDto;
  plans: PackagePlanDto[];
}) {
  const manual =
    project.package ?? project.revisionPolicy ?? project.platforms ?? project.inclusions;

  return (
    <Section title="Package">
      {plans.map((plan) => {
        const term = describeTerm(plan);
        return (
          <div key={plan.id} className="flex flex-col gap-2 border-b pb-3">
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              {plan.name}
              {plan.status !== "active" && <PurchaseStatusBadge status={plan.status} />}
            </p>
            <Facts
              items={[
                ["Revision rounds", describeRevisions(plan.revisionPolicy, plan.revisionRounds)],
                ["Platforms", describePlatforms(plan)],
                ...(term ? [["Term", term] as [string, string]] : []),
              ]}
            />
            <Inclusions items={plan.inclusions} />
          </div>
        );
      })}
      {plans.length === 0 &&
        (manual === null ? (
          <p className="text-muted-foreground">No plan recorded, so inclusions are not confirmed.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Entered by hand. No purchased plan is recorded.
            </p>
            <Facts
              items={[
                ["Package", project.package ?? "Not confirmed"],
                ["Revision rounds", describeRevisions(project.revisionPolicy, project.revisionRounds)],
                ["Platforms", project.platforms ?? "Not confirmed"],
                [
                  "Also included",
                  <span key="i" className="whitespace-pre-wrap">
                    {project.inclusions ?? "Not confirmed"}
                  </span>,
                ],
              ]}
            />
          </>
        ))}
      <Link
        className="self-start text-sm text-primary underline underline-offset-4"
        href={`/projects/${project.id}/plans`}
      >
        {plans.length > 0 ? "Manage plans" : "Add a purchased plan"}
      </Link>
    </Section>
  );
}
