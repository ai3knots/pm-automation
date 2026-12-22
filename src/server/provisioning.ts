import { and, eq, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  dealEvents,
  dealItems,
  deals,
  handoffs,
  payments,
  projectAccountManagers,
  projectPlans,
  projects,
  tasks,
  timelineEntries,
} from "../db/schema";
import { PLAN_CATALOG } from "../lib/catalog";
import type { StaffDto } from "../lib/domain";
import { MANUSCRIPT_STATUSES, type ManuscriptStatus } from "../lib/intake";
import { type Actor, can } from "../lib/rbac";
import { ensureActor } from "./access";
import { AppError } from "./errors";
import { getHandoff, saveHandoff, submitHandoff } from "./handoff";
import { createPlanWork } from "./plan-work";
import { addMonths } from "./plans";
import { parse, parseId } from "./validation";
import { dealProvision } from "./validation-commercial";

export type ProvisionAssignment = {
  bookTitle?: string;
  genre?: string | null;
  pmId?: string | null;
  amId?: string | null;
  additionalAmIds?: string[];
  startDate?: string | null;
  clientTargetDate?: string | null;
  clientTargetReason?: string | null;
  description?: string | null;
  standardWork?: boolean;
};

/**
 * Canonical provisioning of a commercial deal into a delivery project,
 * `project_plans`, `handoffs` draft, onboarding cards, payment
 * `project_id` backfill, `timeline_entries`, and `deal_events`.
 */
export async function provisionProjectFromDeal(
  tx: Db,
  actorOrDto: Actor | StaffDto,
  dealId: string,
  assignment: ProvisionAssignment = {},
) {
  const actor = await ensureActor(tx, actorOrDto);
  if (
    !actor.traits.isSystemAdmin &&
    !can(actor, "projects.write") &&
    !can(actor, "projects.team.assign")
  ) {
    throw new AppError(403, "Your role cannot provision projects from deals");
  }

  const did = parseId(dealId);
  const [deal] = await tx.select().from(deals).where(eq(deals.id, did)).for("update");
  if (!deal) throw new AppError(404, "Deal not found");
  if (deal.status !== "closed_won") {
    throw new AppError(409, `Cannot provision a deal in status "${deal.status}"`);
  }
  if (deal.handoffStatus === "provisioned") {
    throw new AppError(409, "Deal has already been provisioned");
  }

  const items = await tx.select().from(dealItems).where(eq(dealItems.dealId, did));
  const draft = deal.onboardingDraft;

  const pmId = assignment.pmId !== undefined ? assignment.pmId : (deal.assignedPmId ?? null);
  const amId = assignment.amId !== undefined ? assignment.amId : (deal.assignedAmId ?? null);

  let projectId = deal.projectId;
  let createdNewProject = false;
  let bookTitle = assignment.bookTitle?.trim() || draft?.bookTitle?.trim() || deal.title;

  if (!projectId) {
    const [project] = await tx
      .insert(projects)
      .values({
        clientId: deal.clientId,
        brandId: deal.brandId,
        bookTitle,
        genre: assignment.genre !== undefined ? assignment.genre : (draft?.genre ?? null),
        pmId,
        amId,
        createdById: actor.id,
        startDate: assignment.startDate ?? null,
        clientTargetDate: assignment.clientTargetDate ?? null,
        clientTargetReason: assignment.clientTargetReason ?? null,
        description: assignment.description ?? null,
        budgetCents: deal.grossAmountCents,
      })
      .returning();

    projectId = project.id;
    createdNewProject = true;

    if (assignment.additionalAmIds && assignment.additionalAmIds.length > 0) {
      const uniqueAms = [...new Set(assignment.additionalAmIds)].filter((id) => id !== amId);
      if (uniqueAms.length > 0) {
        await tx
          .insert(projectAccountManagers)
          .values(uniqueAms.map((staffId) => ({ projectId: project.id, staffId })))
          .onConflictDoNothing();
      }
    }

    const manuscriptStatus =
      draft?.manuscriptStatus &&
      MANUSCRIPT_STATUSES.includes(draft.manuscriptStatus as ManuscriptStatus)
        ? (draft.manuscriptStatus as ManuscriptStatus)
        : null;

    await tx
      .insert(handoffs)
      .values({
        projectId: project.id,
        manuscriptStatus,
        manuscriptWordCount: draft?.manuscriptWordCount ?? null,
        manuscriptNotes: draft?.manuscriptNotes ?? null,
        clientExpectations: draft?.clientExpectations ?? null,
        promises: draft?.promises ?? null,
        futureRequirements: draft?.futureRequirements ?? null,
        status: "draft",
      })
      .onConflictDoNothing();
  } else {
    const [existingProj] = await tx
      .select({ bookTitle: projects.bookTitle })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!existingProj) throw new AppError(404, "Linked project not found");
    bookTitle = existingProj.bookTitle;
  }

  // Create project_plans from deal_items
  const itemToPlanId = new Map<string, string>();
  const createdPlans: { id: string; planCode: (typeof items)[number]["planCode"] }[] = [];

  for (const item of items) {
    if (item.projectPlanId) {
      itemToPlanId.set(item.id, item.projectPlanId);
      continue;
    }

    const catalog = item.planCode ? PLAN_CATALOG[item.planCode] : null;
    const startsOn = item.startsOn ?? null;
    const endsOn =
      startsOn && catalog?.durationMonths ? addMonths(startsOn, catalog.durationMonths) : null;
    const includedWithId = item.includedWithItemId
      ? (itemToPlanId.get(item.includedWithItemId) ?? null)
      : null;

    const [plan] = await tx
      .insert(projectPlans)
      .values({
        projectId,
        dealId: deal.id,
        planCode: item.planCode,
        name: item.name,
        category: item.category,
        listPriceMinCents: catalog ? catalog.listPrice.minCents : null,
        listPriceMaxCents: catalog ? catalog.listPrice.maxCents : null,
        agreedPriceCents: item.lineTotalCents,
        inclusions: item.inclusions.length > 0 ? item.inclusions : catalog ? [...catalog.inclusions] : [],
        platforms: catalog?.platforms ? [...catalog.platforms] : null,
        platformCount: catalog?.platformCount ?? null,
        startsOn,
        endsOn,
        includedWithId,
        status: "active",
      })
      .returning();

    itemToPlanId.set(item.id, plan.id);
    createdPlans.push({ id: plan.id, planCode: plan.planCode });

    await tx
      .update(dealItems)
      .set({ projectPlanId: plan.id })
      .where(eq(dealItems.id, item.id));

  }

  // Standard plan work + onboarding cards
  const shouldCreateWork = assignment.standardWork !== false;
  if (shouldCreateWork) {
    const actorAsPm: StaffDto = {
      id: actor.id,
      name: actor.name,
      email: actor.email,
      role: "project_manager_sales",
      isActive: true,
    };
    for (const plan of createdPlans) {
      if (plan.planCode) {
        await createPlanWork(tx, actorAsPm, projectId, plan);
      }
    }

    if (createdNewProject) {
      const cardOwnerId = pmId ?? amId ?? actor.id;
      await tx.insert(tasks).values({
        projectId,
        title: `Review and confirm handoff: ${bookTitle}`,
        description: `Provisioned from deal ${deal.dealNumber}. Review the sales handoff and accept it, or send it back with what needs fixing.`,
        assigneeId: cardOwnerId,
        priority: "high",
        estimatedHours: 0.5,
        createdById: actor.id,
      });
    }
  }

  // What sales recorded in the close-deal dialog, including which forms they sent. Saved once the
  // plans exist, so the checklist sees them. A complete one goes to the PM straight away.
  if (createdNewProject && draft?.handoff) {
    // A discount on the deal is a free item the PM should know about, so sales does not retype it.
    const discount =
      deal.discountCents > 0 ? `Discount given${deal.discountReason ? `: ${deal.discountReason}` : ""}` : null;
    await saveHandoff(tx, actor, projectId, { extrasGiven: discount, ...draft.handoff });
    if ((await getHandoff(tx, projectId)).missing.length === 0) {
      await submitHandoff(tx, actor, projectId);
    }
  }

  // Backfill payments.project_id where null (allowed by payments_immutable_update trigger)
  await tx
    .update(payments)
    .set({ projectId })
    .where(and(eq(payments.dealId, deal.id), isNull(payments.projectId)));

  // Mark deal provisioned
  await tx
    .update(deals)
    .set({
      projectId,
      handoffStatus: "provisioned",
      assignedPmId: pmId,
      assignedAmId: amId,
    })
    .where(eq(deals.id, deal.id));

  await tx.insert(timelineEntries).values({
    projectId,
    occurredAt: new Date(),
    recordedByType: "staff",
    recordedByStaffId: actor.id,
    kind: "record_change",
    summary: createdNewProject
      ? `Project provisioned from deal ${deal.dealNumber}`
      : `Upsell deal ${deal.dealNumber} provisioned onto project`,
  });

  await tx.insert(dealEvents).values({
    dealId: deal.id,
    actorId: actor.id,
    kind: "provisioned",
    summary: `Provisioned onto project ${bookTitle}`,
    changes: [
      { entity: "deal", entityId: deal.id, field: "projectId", from: deal.projectId, to: projectId },
      {
        entity: "deal",
        entityId: deal.id,
        field: "handoffStatus",
        from: deal.handoffStatus,
        to: "provisioned",
      },
    ],
  });

  return {
    dealId: deal.id,
    projectId,
    bookTitle,
    createdNewProject,
    plansCreated: createdPlans.length,
  };
}

export async function provisionDeal(
  db: Db,
  actorOrDto: Actor | StaffDto,
  dealId: string,
  input: unknown = {},
) {
  const values = parse(dealProvision, input);
  return db.transaction((tx) => provisionProjectFromDeal(tx, actorOrDto, dealId, values));
}
