// The client work a purchase starts with, as its plan in the catalog lists it. It is
// created in To Do with no date, for the project's PM to date and own.
import { and, eq, isNotNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { projects, tasks } from "../db/schema";
import { PLAN_CATALOG, type PlanCode } from "../lib/catalog";
import { CLIENT_WORK_TYPE_LABELS, type StaffDto } from "../lib/domain";
import { addDependency } from "./task-dependencies";
import { createTask } from "./tasks";

/**
 * Standard work that follows from something that has already happened (a plan was
 * bought, a cover was approved) is added whoever recorded it, and under their name.
 */
export const asAccountManager = (actor: StaffDto): StaffDto => ({
  ...actor,
  role: "project_manager_sales",
});

/** Adds the plan's client work to a project. Work already there for this plan is left alone. */
export async function createPlanWork(
  db: Db,
  actor: StaffDto,
  projectId: string,
  plan: { id: string; planCode: PlanCode },
) {
  const templates = PLAN_CATALOG[plan.planCode].clientWork;
  if (templates.length === 0) return 0;
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const ownerId = project.pmId ?? project.amId ?? actor.id;
  const existing = await db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.planId, plan.id), isNotNull(tasks.clientType)));

  const ids = new Map<string, string>();
  let created = 0;
  for (const item of templates) {
    const title = item.name ?? CLIENT_WORK_TYPE_LABELS[item.type];
    const there = existing.find((e) => e.title === title);
    if (there) {
      ids.set(item.key, there.id);
      continue;
    }
    const card = await createTask(db, asAccountManager(actor), projectId, {
      title,
      clientType: item.type,
      planId: plan.id,
      ownerId,
      priority: "medium",
      estimatedHours: 1,
    });
    ids.set(item.key, card.id);
    created += 1;
  }
  for (const item of templates) {
    for (const before of item.after ?? []) {
      await addDependency(db, ids.get(item.key)!, ids.get(before)!);
    }
  }
  return created;
}
