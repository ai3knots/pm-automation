// Client work already part-way along, for the demo data and the tests. The card is
// added as anyone would add it, or taken from the standard work a plan started the
// project with, if that piece is still untouched.
import { and, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "../src/db/client";
import { projects, tasks } from "../src/db/schema";
import { CLIENT_WORK_TYPE_LABELS, type ClientWorkType, type StaffDto } from "../src/lib/domain";
import type { TaskStage } from "../src/lib/task-board";
import { getClientWork } from "../src/server/client-tasks";
import { createTask } from "../src/server/tasks";

export type NewClientWork = {
  type: ClientWorkType;
  /** Left out, the type is the name. */
  name?: string;
  stage?: TaskStage;
  dueDate?: string;
  waitingSince?: string;
  clientNextStep?: string;
  description?: string;
  /** Left out, the project's PM, then its AM, then whoever adds it. */
  ownerId?: string;
};

export async function addClientWork(db: Db, actor: StaffDto, projectId: string, work: NewClientWork) {
  const { type, name, stage = "todo", waitingSince, ownerId, ...fields } = work;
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
        inArray(tasks.stage, ["onboarded", "todo"]),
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
  // A plan's card waits in Project Onboarded: work added by hand is triaged straight away.
  if (stage !== "todo" || waitingSince || spare) {
    await db
      .update(tasks)
      .set({
        stage,
        waitingSince:
          waitingSince !== undefined
            ? waitingSince
            : stage === "completed" || stage === "on_hold" || stage === "cancelled" || stage === "published"
              ? null
              : undefined,
      })
      .where(eq(tasks.id, id));
  }
  return getClientWork(db, id);
}
