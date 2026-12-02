// Internal work for staff. Never part of project status.
import { and, asc, eq, type SQL } from "drizzle-orm";

import type { Db } from "../db/client";
import { projects, type RecordChange, staffUsers, tasks } from "../db/schema";
import { dateIn, formatDate } from "../lib/dates";
import { type StaffDto, type TaskDto, TASK_STATUS_LABELS } from "../lib/domain";
import { requireActiveStaff } from "./assignees";
import { AppError } from "./errors";
import { businessTimeZone } from "./time-zone";
import { diff, recordChange } from "./timeline";
import { compareUrgency, isOverdue } from "./urgency";
import { parse, parseId, taskCreate, taskUpdate } from "./validation";

async function selectTasks(db: Db, where: SQL | undefined, now = new Date()): Promise<TaskDto[]> {
  const rows = await db
    .select({ task: tasks, bookTitle: projects.bookTitle, assigneeName: staffUsers.name })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(staffUsers, eq(tasks.assigneeId, staffUsers.id))
    .where(where)
    .orderBy(asc(tasks.createdAt));
  const today = dateIn(businessTimeZone(), now);
  return rows.map(({ task, bookTitle, assigneeName }) => ({
    id: task.id,
    projectId: task.projectId,
    bookTitle,
    title: task.title,
    assigneeId: task.assigneeId,
    assigneeName,
    dueDate: task.dueDate,
    status: task.status,
    overdue: isOverdue(task, today),
  }));
}

const openFirst = (a: TaskDto, b: TaskDto) =>
  Number(a.status !== "open") - Number(b.status !== "open") || compareUrgency(a, b);

export async function listProjectTasks(db: Db, projectId: string) {
  return (await selectTasks(db, eq(tasks.projectId, parseId(projectId)))).sort(openFirst);
}

export async function listOpenTasksFor(db: Db, assigneeId: string, now = new Date()) {
  const where = and(eq(tasks.assigneeId, assigneeId), eq(tasks.status, "open"));
  return (await selectTasks(db, where, now)).sort(compareUrgency);
}

/** Open task counts by project, for any assignee. */
export async function listOpenTasks(db: Db) {
  return db.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.status, "open"));
}

export async function createTask(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(taskCreate, input);
  return db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, parseId(projectId)));
    if (!project) throw new AppError(404, "Project not found");
    const assignee = await requireActiveStaff(tx, values.assigneeId);

    const [task] = await tx
      .insert(tasks)
      .values({ ...values, projectId: project.id })
      .returning();
    const due = task.dueDate ? `, due ${formatDate(task.dueDate)}` : "";
    await recordChange(
      tx,
      actor,
      project.id,
      `Task added for ${assignee.name}: "${task.title}"${due}`,
    );
    const [dto] = await selectTasks(tx, eq(tasks.id, task.id));
    return dto;
  });
}

const FIELD_LABELS = {
  title: "Title",
  assigneeId: "Assignee",
  dueDate: "Due date",
  status: "Status",
} as const;

export async function updateTask(db: Db, actor: StaffDto, id: string, input: unknown) {
  const values = parse(taskUpdate, input);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(tasks)
      .where(eq(tasks.id, parseId(id)))
      .for("update");
    if (!current) throw new AppError(404, "Task not found");

    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes = diff("task", current.id, current, values, fields);
    if (changes.length > 0) {
      if (values.assigneeId && values.assigneeId !== current.assigneeId) {
        await requireActiveStaff(tx, values.assigneeId);
      }
      await tx.update(tasks).set(values).where(eq(tasks.id, current.id));
      const staff = await tx.select().from(staffUsers);
      const format = (field: string, value: RecordChange["from"]) => {
        if (value === null) return "none";
        if (field === "assigneeId") return staff.find((s) => s.id === value)?.name ?? "unknown";
        if (field === "status") return TASK_STATUS_LABELS[value as TaskDto["status"]];
        if (field === "dueDate") return formatDate(String(value));
        return `"${value}"`;
      };
      const described = changes
        .map((c) => {
          const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
          return `${label} changed from ${format(c.field, c.from)} to ${format(c.field, c.to)}`;
        })
        .join("; ");
      await recordChange(
        tx,
        actor,
        current.projectId,
        `Task "${current.title}": ${described}`,
        changes,
      );
    }
    const [dto] = await selectTasks(tx, eq(tasks.id, current.id));
    return dto;
  });
}
