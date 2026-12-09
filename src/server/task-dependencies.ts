// Client work that comes after other client work. Advice only: a card shows what it
// is waiting for, and the PM is told when work can start. Nothing here stops a move.
import { and, eq, inArray, notInArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { projects, tasks, taskDependencies } from "../db/schema";
import type { ClientWorkType, StaffDto } from "../lib/domain";
import { CLOSED_STAGES } from "../lib/task-board";
import { AppError } from "./errors";
import { createTask } from "./tasks";

type Work = { id: string; projectId: string; type: ClientWorkType };

const open = notInArray(tasks.stage, [...CLOSED_STAGES]);

/** Makes one piece of client work follow another. Both on one project, and never in a circle. */
export async function addDependency(db: Db, taskId: string, dependsOnId: string) {
  if (taskId === dependsOnId) throw new AppError(400, "Work cannot wait for itself");
  const both = await db
    .select({ id: tasks.id, projectId: tasks.projectId, clientType: tasks.clientType })
    .from(tasks)
    .where(inArray(tasks.id, [taskId, dependsOnId]));
  if (both.length !== 2 || both.some((t) => t.clientType === null)) {
    throw new AppError(400, "Only client work can follow other client work");
  }
  if (both[0].projectId !== both[1].projectId) {
    throw new AppError(400, "Work can only follow work on the same project");
  }
  // Would the other one end up waiting for this one, however many steps away?
  const edges = await db
    .select({ taskId: taskDependencies.taskId, dependsOnId: taskDependencies.dependsOnId })
    .from(taskDependencies)
    .innerJoin(tasks, eq(taskDependencies.taskId, tasks.id))
    .where(eq(tasks.projectId, both[0].projectId));
  const seen = new Set<string>();
  const queue = [dependsOnId];
  while (queue.length > 0) {
    const at = queue.pop()!;
    if (at === taskId) throw new AppError(409, "That would make the work wait for itself");
    if (seen.has(at)) continue;
    seen.add(at);
    for (const edge of edges) if (edge.taskId === at) queue.push(edge.dependsOnId);
  }
  await db.insert(taskDependencies).values({ taskId, dependsOnId }).onConflictDoNothing();
}

/** For each card, the titles of the work it follows that is not yet finished. */
export async function waitingFor(db: Db, taskIds: string[]) {
  const waiting = new Map<string, string[]>();
  if (taskIds.length === 0) return waiting;
  const rows = await db
    .select({ taskId: taskDependencies.taskId, title: tasks.title })
    .from(taskDependencies)
    .innerJoin(tasks, eq(taskDependencies.dependsOnId, tasks.id))
    .where(and(inArray(taskDependencies.taskId, taskIds), open))
    .orderBy(tasks.createdAt, tasks.title);
  for (const { taskId, title } of rows) waiting.set(taskId, [...(waiting.get(taskId) ?? []), title]);
  return waiting;
}

/** A card for the PM, unless the same one is already open on the project. */
async function card(db: Db, actor: StaffDto, projectId: string, title: string, description: string) {
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const [same] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.title, title), open));
  if (same) return;
  await createTask(db, actor, projectId, {
    title,
    description,
    estimatedHours: 0.25,
    priority: "medium",
    ownerId: project.pmId ?? project.amId ?? actor.id,
  });
}

/**
 * Client work has just been approved by the client. A finished cover means
 * pre-publishing preparations can begin, and work whose every predecessor is now
 * finished can start. Both are cards for the PM, never a change to the work itself.
 */
export async function announceCompleted(db: Db, actor: StaffDto, work: Work) {
  const [{ bookTitle }] = await db
    .select({ bookTitle: projects.bookTitle })
    .from(projects)
    .where(eq(projects.id, work.projectId));
  if (work.type === "cover") {
    await card(
      db,
      actor,
      work.projectId,
      `Start pre-publishing preparations: ${bookTitle}`,
      "The cover is approved. Pre-publishing preparations can begin now, whatever else is still in progress.",
    );
  }
  const after = await db
    .select({ id: tasks.id, title: tasks.title })
    .from(taskDependencies)
    .innerJoin(tasks, eq(taskDependencies.taskId, tasks.id))
    .where(and(eq(taskDependencies.dependsOnId, work.id), open));
  const still = await waitingFor(
    db,
    after.map((r) => r.id),
  );
  for (const next of after) {
    if (still.has(next.id)) continue;
    await card(
      db,
      actor,
      work.projectId,
      `${next.title} can start: ${bookTitle}`,
      `Everything it follows is finished. This is advice: it can be started earlier or later.`,
    );
  }
}
