// The two things clients most often ask about: what is holding the book up, and
// what their package includes.
import { DueDate } from "@/components/due-date";
import { NextSteps } from "@/components/next-steps";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WaitingOn } from "@/components/waiting-on";
import type { DeliverableDto, ProjectDto, StaffDeliverableDto } from "@/lib/domain";

import { deliverableTitle } from "./deliverables-section";

function Facts({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {items.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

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

export function PackageCard({ project }: { project: ProjectDto }) {
  const rounds = project.revisionRounds;
  return (
    <Card role="region" aria-label="Package">
      <CardHeader>
        <CardTitle>Package</CardTitle>
      </CardHeader>
      <CardContent>
        <Facts
          items={[
            ["Package", project.package ?? "Not confirmed"],
            ["Revision rounds", rounds === null ? "Not confirmed" : rounds || "None included"],
            ["Platforms", project.platforms ?? "Not confirmed"],
            [
              "Also included",
              <span key="i" className="whitespace-pre-wrap">
                {project.inclusions ?? "Not confirmed"}
              </span>,
            ],
          ]}
        />
      </CardContent>
    </Card>
  );
}
