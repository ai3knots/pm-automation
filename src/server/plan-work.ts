// The client work a purchase starts with, as its plan in the catalog lists it. It is
// created in Project Onboarded with no date, for the project's PM to triage into To Do, date and own.
import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { projects } from "../db/schema";
import { PLAN_CATALOG, type PlanCode } from "../lib/catalog";
import { CLIENT_WORK_TYPE_LABELS, type StaffDto } from "../lib/domain";
import { createTask } from "./tasks";

/**
 * Standard work that follows from something that has already happened (a plan was
 * bought) is added whoever recorded it, and under their name.
 */
export const asAccountManager = (actor: StaffDto): StaffDto => ({
  ...actor,
  role: "project_manager_sales",
});

/** Adds the plan's client work to a project. Custom plans (null planCode) start no template work. */
export async function createPlanWork(
  db: Db,
  actor: StaffDto,
  projectId: string,
  plan: { id: string; planCode: PlanCode | null },
) {
  if (!plan.planCode) return 0;
  const templates = PLAN_CATALOG[plan.planCode].clientWork;
  if (templates.length === 0) return 0;
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const ownerId = project.pmId ?? project.amId ?? actor.id;

  let created = 0;
  for (const item of templates) {
    const title = item.name ?? CLIENT_WORK_TYPE_LABELS[item.type];
    await createTask(
      db,
      asAccountManager(actor),
      projectId,
      {
        title,
        clientType: item.type,
        ownerId,
        priority: "medium",
        estimatedHours: 1,
      },
      { stage: "onboarded" },
    );
    created += 1;
  }
  return created;
}
