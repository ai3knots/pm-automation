"use client";

import { useQuery } from "@tanstack/react-query";
import { Package, Pencil, Plus, TrendingUp } from "lucide-react";
import { useState } from "react";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { ProjectHeading } from "@/components/projects/project-heading";
import { PurchaseStatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { PLAN_CATALOG } from "@/lib/catalog";
import { type ProjectDto } from "@/lib/domain";
import type { PlanDto } from "@/lib/intake-types";
import { formatMoney, formatPriceRange } from "@/lib/money";
import { cn } from "@/lib/utils";

import { AddPlanForm } from "./add-plan-form";
import { EditPlanForm } from "./edit-plan-form";
import { describePlatforms, describeTerm, Facts, Inclusions } from "./plan-facts";
import { StaffCautions } from "./staff-cautions";
import { UpsellDrawer } from "./upsell-drawer";

function PlanCard({ plan, parent }: { plan: PlanDto; parent?: PlanDto }) {
  const term = describeTerm(plan);
  return (
    <article
      aria-label={plan.name}
      className={cn(
        "flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5",
        plan.status === "cancelled" && "bg-muted/60",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-heading text-lg font-semibold wrap-anywhere">{plan.name}</h2>
          <PurchaseStatusBadge status={plan.status} />
        </div>
        <FormDialog
          title={`Edit ${plan.name}`}
          trigger="Edit"
          variant="outline"
          size="sm"
          icon={<Pencil data-icon="inline-start" aria-hidden="true" />}
        >
          {(close) => <EditPlanForm plan={plan} onSaved={close} />}
        </FormDialog>
      </div>
      <Facts
        items={[
          [
            "Agreed price",
            parent ? `No charge, included with ${parent.name}` : formatMoney(plan.agreedPriceCents),
          ],
          [
            "List price",
            plan.listPriceMinCents !== null && plan.listPriceMaxCents !== null
              ? formatPriceRange(plan.listPriceMinCents, plan.listPriceMaxCents)
              : "Custom service",
          ],
          ["Platforms", describePlatforms(plan)],
          ["Term", term ?? "No dates recorded"],
        ]}
      />
      <Inclusions items={plan.inclusions} />
      {plan.planCode && <StaffCautions notes={PLAN_CATALOG[plan.planCode].internalNotes} />}
    </article>
  );
}

export function PlansView({
  initialProject,
  initialPlans,
}: {
  initialProject: ProjectDto;
  initialPlans: PlanDto[];
}) {
  const { id } = initialProject;
  const [upsellOpen, setUpsellOpen] = useState(false);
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
    <div className="flex flex-col gap-6">
      <ProjectHeading
        project={project.data}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setUpsellOpen(true)}
            >
              <TrendingUp data-icon="inline-start" aria-hidden="true" />
              Record upsell
            </Button>
            <FormDialog
              title="Add purchased plan"
              size="sm"
              icon={<Plus data-icon="inline-start" aria-hidden="true" />}
              side
            >
              {(close) => <AddPlanForm projectId={id} plans={plans.data} onSaved={close} />}
            </FormDialog>
          </div>
        }
      />
      <FormError error={project.error ?? plans.error} />
      {plans.data.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No purchased plans yet."
          description="Record what the client bought with Add purchased plan. That adds the standard client work and starts tracking the briefs it normally needs."
        />
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {plans.data.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              parent={plans.data.find((p) => p.id === plan.includedWithId)}
            />
          ))}
        </div>
      )}
      <UpsellDrawer
        open={upsellOpen}
        onOpenChange={setUpsellOpen}
        projectId={id}
        bookTitle={project.data.bookTitle}
      />
    </div>
  );
}
