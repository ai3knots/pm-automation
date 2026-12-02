"use client";

import { useQuery } from "@tanstack/react-query";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ProjectHeading } from "@/components/projects/project-heading";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { PLAN_CATALOG, PURCHASE_STATUS_LABELS } from "@/lib/catalog";
import { describeRevisions, type ProjectDto } from "@/lib/domain";
import type { PlanDto } from "@/lib/intake-types";
import { formatMoney, formatPriceRange } from "@/lib/money";

import { AddPlanForm } from "./add-plan-form";
import { EditPlanForm } from "./edit-plan-form";
import { describePlatforms, describeTerm, Facts, Inclusions } from "./plan-facts";
import { StaffCautions } from "./staff-cautions";

export function PlansView({
  initialProject,
  initialPlans,
}: {
  initialProject: ProjectDto;
  initialPlans: PlanDto[];
}) {
  const { id } = initialProject;
  const project = useQuery({
    queryKey: ["projects", id],
    queryFn: () => api<ProjectDto>(`/projects/${id}`),
    initialData: initialProject,
  });
  const plans = useQuery({
    queryKey: ["projects", id, "plans"],
    queryFn: () => api<PlanDto[]>(`/projects/${id}/plans`),
    initialData: initialPlans,
  });

  return (
    <div className="grid gap-6">
      <ProjectHeading project={project.data} />
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Purchased plans</h2>
        <FormDialog title="Add purchased plan">
          {(close) => <AddPlanForm projectId={id} plans={plans.data} onSaved={close} />}
        </FormDialog>
      </div>
      <FormError error={project.error ?? plans.error} />
      {plans.data.length === 0 && (
        <p className="text-muted-foreground">
          No purchased plans yet. Adding one also starts tracking the briefs it normally needs.
        </p>
      )}
      {plans.data.map((plan) => {
        const parent = plans.data.find((p) => p.id === plan.includedWithId);
        const term = describeTerm(plan);
        return (
          <Card key={plan.id} role="article" aria-label={plan.name}>
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <CardTitle className="flex flex-wrap items-center gap-2">
                {plan.name}
                <Badge variant={plan.status === "active" ? "default" : "secondary"}>
                  {PURCHASE_STATUS_LABELS[plan.status]}
                </Badge>
              </CardTitle>
              <FormDialog title={`Edit ${plan.name}`} trigger="Edit" variant="outline" size="sm">
                {(close) => <EditPlanForm plan={plan} onSaved={close} />}
              </FormDialog>
            </CardHeader>
            <CardContent className="grid gap-3">
              <Facts
                items={[
                  [
                    "Agreed price",
                    parent
                      ? `No charge, included with ${parent.name}`
                      : formatMoney(plan.agreedPriceCents),
                  ],
                  ["List price", formatPriceRange(plan.listPriceMinCents, plan.listPriceMaxCents)],
                  ["Revision rounds", describeRevisions(plan.revisionPolicy, plan.revisionRounds)],
                  ["Platforms", describePlatforms(plan)],
                  ["Term", term ?? "No dates recorded"],
                ]}
              />
              <Inclusions items={plan.inclusions} />
              <StaffCautions notes={PLAN_CATALOG[plan.planCode].internalNotes} />
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
