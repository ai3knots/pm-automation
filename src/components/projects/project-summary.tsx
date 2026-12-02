// The two things clients most often ask about: what is holding the book up, and
// what their package includes.
import Link from "next/link";

import { DueDate } from "@/components/due-date";
import { NextSteps } from "@/components/next-steps";
import { describePlatforms, describeTerm, Facts, Inclusions } from "@/components/plans/plan-facts";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WaitingOn } from "@/components/waiting-on";
import { PURCHASE_STATUS_LABELS } from "@/lib/catalog";
import {
  type DeliverableDto,
  deliverableTitle,
  describeRevisions,
  type ProjectDto,
  type StaffDeliverableDto,
} from "@/lib/domain";
import type { PackagePlanDto } from "@/lib/intake-types";

export function BottleneckCard({
  bottleneck,
  internalNextStep,
  others,
}: {
  bottleneck: DeliverableDto | null;
  internalNextStep: StaffDeliverableDto["internalNextStep"];
  others: number;
}) {
  return (
    <Card role="region" aria-label="Current bottleneck">
      <CardHeader>
        <CardTitle>Current bottleneck</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {bottleneck ? (
          <>
            <p className="font-medium">{deliverableTitle(bottleneck)}</p>
            <Facts
              items={[
                ["Waiting on", <WaitingOn key="w" item={bottleneck} />],
                [
                  "Due",
                  <DueDate key="d" date={bottleneck.dueDate} overdue={bottleneck.overdue} />,
                ],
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
      </CardContent>
    </Card>
  );
}

/** Purchased plans are the package. Hand-entered details show only while there are none. */
export function PackageCard({ project, plans }: { project: ProjectDto; plans: PackagePlanDto[] }) {
  const manage = (
    <Link className="text-sm underline" href={`/projects/${project.id}/plans`}>
      {plans.length > 0 ? "Manage plans" : "Add a purchased plan"}
    </Link>
  );
  const manual =
    project.package ?? project.revisionPolicy ?? project.platforms ?? project.inclusions;

  return (
    <Card role="region" aria-label="Package">
      <CardHeader>
        <CardTitle>Package</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {plans.map((plan) => {
          const term = describeTerm(plan);
          return (
            <div key={plan.id} className="grid gap-2 border-b pb-3 last-of-type:border-b-0">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {plan.name}
                {plan.status !== "active" && (
                  <Badge variant="secondary">{PURCHASE_STATUS_LABELS[plan.status]}</Badge>
                )}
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
                  [
                    "Revision rounds",
                    describeRevisions(project.revisionPolicy, project.revisionRounds),
                  ],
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
        <p>{manage}</p>
      </CardContent>
    </Card>
  );
}
