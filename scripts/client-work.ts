// Client work already part-way along, for the demo data and the tests. The card is
// added as anyone would add it, or taken from the standard work a plan started the
// project with, if that piece is still untouched. Only where it has got to, since when, and an
// earlier version number are written straight in.
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../src/db/client";
import { projects, tasks, taskVersions } from "../src/db/schema";
import { CLIENT_WORK_TYPE_LABELS, type ClientWorkType, type StaffDto } from "../src/lib/domain";
import type { TaskStage } from "../src/lib/task-board";
import { getClientWork } from "../src/server/client-tasks";
import { createTask } from "../src/server/tasks";

export type NewClientWork = {
  type: ClientWorkType;
  /** Left out, the type is the name. */
  name?: string;
  stage?: Extract<TaskStage, "todo" | "in_progress" | "waiting" | "on_hold">;
  dueDate?: string;
  waitingSince?: string;
  version?: number;
  clientNextStep?: string;
  description?: string;
  /** Left out, the project's PM, then its AM, then whoever adds it. */
  ownerId?: string;
  planId?: string;
};

export async function addClientWork(db: Db, actor: StaffDto, projectId: string, work: NewClientWork) {
  const { type, name, stage = "todo", waitingSince, version, ownerId, ...fields } = work;
  const [project] = await db
    .select({ pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const title = name ?? CLIENT_WORK_TYPE_LABELS[type];
  const [spare] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        eq(tasks.clientType, type),
        eq(tasks.title, title),
        eq(tasks.stage, "todo"),
        isNotNull(tasks.planId),
        isNull(tasks.dueDate),
        isNull(tasks.clientNextStep),
      ),
    )
    .limit(1);
  const id = spare
    ? (
        await db
          .update(tasks)
          .set({
            dueDate: fields.dueDate,
            clientNextStep: fields.clientNextStep,
            description: fields.description,
            updatedAt: new Date(),
            ...(ownerId && { assigneeId: ownerId }),
          })
          .where(eq(tasks.id, spare.id))
          .returning({ id: tasks.id })
      )[0].id
    : (
        await createTask(db, actor, projectId, {
          ...fields,
          clientType: type,
          title,
          ownerId: ownerId ?? project.pmId ?? project.amId ?? actor.id,
          priority: "medium",
          estimatedHours: 1,
        })
      ).id;
  if (stage !== "todo" || waitingSince) {
    await db
      .update(tasks)
      .set({
        stage,
        resumeStage: stage === "on_hold" ? "in_progress" : null,
        waitingSince: stage === "on_hold" ? null : waitingSince,
      })
      .where(eq(tasks.id, id));
  }
  if (version && version > 1) {
    await db.update(tasks).set({ version }).where(eq(tasks.id, id));
    await db.update(taskVersions).set({ number: version }).where(eq(taskVersions.taskId, id));
  }
  return getClientWork(db, id);
}
