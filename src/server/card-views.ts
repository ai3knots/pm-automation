// What the board and card pages are made of. People limited to task work are sent
// these, so everything here is picked field by field, never handed over whole.
import { and, asc, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  agentSessions,
  deliverables,
  projectAccountManagers,
  projectMembers,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "../db/schema";
import { FLOW_LABELS } from "../lib/agent";
import { dateIn } from "../lib/dates";
import {
  type ActivityDto,
  type CardDeliverableDto,
  type CardPageDto,
  deliverableTitle,
  type MyBoardDto,
  type StaffDto,
  type TaskBoardDto,
  type TaskDto,
  type TaskProjectDto,
} from "../lib/domain";
import { departmentsLedBy } from "../lib/roles";
import { CLOSED_STAGES } from "../lib/task-board";
import { AppError } from "./errors";
import { listAttachments } from "./attachments";
import { listComments } from "./comments";
import { requireProjectView } from "./project-access";
import { getCardOptions, listProjectTasks, readableBy, readersOf, requireCard, selectTasks } from "./tasks";
import { businessTimeZone } from "./time-zone";
import { isOverdue } from "./urgency";
import { parseId } from "./validation";

async function cardDeliverables(
  db: Db,
  where: ReturnType<typeof and>,
  now: Date,
): Promise<CardDeliverableDto[]> {
  const rows = await db
    .select({
      id: deliverables.id,
      type: deliverables.type,
      name: deliverables.name,
      version: deliverables.version,
      status: deliverables.status,
      dueDate: deliverables.dueDate,
      archivedAt: deliverables.archivedAt,
    })
    .from(deliverables)
    .where(where)
    .orderBy(asc(deliverables.createdAt));
  const today = dateIn(businessTimeZone(), now);
  return rows.map((d) => ({
    id: d.id,
    title: deliverableTitle(d),
    status: d.status,
    dueDate: d.dueDate,
    overdue: d.archivedAt === null && isOverdue(d, today),
    archived: d.archivedAt !== null,
  }));
}

async function taskProject(db: Db, id: string, now: Date): Promise<TaskProjectDto> {
  const pm = alias(staffUsers, "view_pm");
  const am = alias(staffUsers, "view_am");
  const [{ amName, ...project }] = await db
    .select({
      id: projects.id,
      bookTitle: projects.bookTitle,
      icon: projects.icon,
      color: projects.color,
      description: projects.description,
      tags: projects.tags,
      startDate: projects.startDate,
      endDate: projects.endDate,
      estimatedHours: projects.estimatedHours,
      stage: projects.stage,
      state: projects.state,
      pmName: pm.name,
      amName: am.name,
    })
    .from(projects)
    .leftJoin(pm, eq(projects.pmId, pm.id))
    .leftJoin(am, eq(projects.amId, am.id))
    .where(eq(projects.id, id));
  const others = await db
    .select({ name: staffUsers.name })
    .from(projectAccountManagers)
    .innerJoin(staffUsers, eq(projectAccountManagers.staffId, staffUsers.id))
    .where(eq(projectAccountManagers.projectId, id))
    .orderBy(asc(staffUsers.name));
  return {
    ...project,
    amNames: [...(amName ? [amName] : []), ...others.map((o) => o.name)],
    deliverables: await cardDeliverables(
      db,
      and(eq(deliverables.projectId, id), isNull(deliverables.archivedAt)),
      now,
    ),
  };
}

async function peopleOn(db: Db, cards: TaskDto[]): Promise<TaskBoardDto["people"]> {
  const ids = [...new Set(cards.flatMap((c) => [c.ownerId, ...c.members.map((m) => m.id)]))];
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: staffUsers.id,
      name: staffUsers.name,
      role: staffUsers.role,
      department: staffUsers.department,
    })
    .from(staffUsers)
    .where(inArray(staffUsers.id, ids))
    .orderBy(asc(staffUsers.name), asc(staffUsers.id));
  return rows.map(({ id, name, role, department }) => ({
    id,
    name,
    departments: department ? [department] : [...departmentsLedBy(role)],
  }));
}

export async function getTaskBoard(
  db: Db,
  actor: StaffDto,
  projectId: string,
  now = new Date(),
): Promise<TaskBoardDto> {
  const id = await requireProjectView(db, actor, projectId);
  const cards = await listProjectTasks(db, actor, id);
  return {
    project: await taskProject(db, id, now),
    tasks: cards,
    people: await peopleOn(db, cards),
    options: await getCardOptions(db, actor, id),
  };
}

/** What has been recorded about one card, newest first. */
async function activityOf(db: Db, taskId: string): Promise<ActivityDto[]> {
  const rows = await db
    .select({
      id: timelineEntries.id,
      at: timelineEntries.occurredAt,
      summary: timelineEntries.summary,
      staffName: staffUsers.name,
      flow: agentSessions.flow,
    })
    .from(timelineEntries)
    .leftJoin(staffUsers, eq(timelineEntries.recordedByStaffId, staffUsers.id))
    .leftJoin(agentSessions, eq(timelineEntries.agentSessionId, agentSessions.id))
    .where(eq(timelineEntries.taskId, taskId))
    .orderBy(desc(timelineEntries.occurredAt), desc(timelineEntries.recordedAt));
  return rows.map(({ id, at, summary, staffName, flow }) => ({
    id,
    at: at.toISOString(),
    who: flow ? `Voice agent, ${FLOW_LABELS[flow].toLowerCase()}` : (staffName ?? "System"),
    summary,
  }));
}

export async function getCardPage(
  db: Db,
  actor: StaffDto,
  taskId: string,
  now = new Date(),
): Promise<CardPageDto> {
  const [task] = await selectTasks(
    db,
    and(eq(tasks.id, parseId(taskId)), readableBy(db, actor)),
    now,
  );
  if (!task) throw new AppError(404, "Task not found");
  const related = task.deliverableId
    ? await cardDeliverables(db, and(eq(deliverables.id, task.deliverableId)), now)
    : [];
  const readers = await readersOf(db, await requireCard(db, actor, task.id));
  return {
    task,
    project: { id: task.projectId, bookTitle: task.bookTitle },
    deliverable: related[0] ?? null,
    activity: await activityOf(db, task.id),
    comments: await listComments(db, actor, task.id),
    attachments: await listAttachments(db, actor, task.id),
    mentionable: readers.filter((person) => person.id !== actor.id),
    options: await getCardOptions(db, actor, task.projectId),
    timeZone: businessTimeZone(),
  };
}

/** The projects someone has been brought onto, with how many unfinished cards they can see. */
export async function listMyBoards(db: Db, staff: StaffDto): Promise<MyBoardDto[]> {
  const mine = await db
    .select({
      id: projects.id,
      bookTitle: projects.bookTitle,
      icon: projects.icon,
      color: projects.color,
      state: projects.state,
    })
    .from(projectMembers)
    .innerJoin(projects, eq(projectMembers.projectId, projects.id))
    .where(eq(projectMembers.staffId, staff.id))
    .orderBy(asc(projects.bookTitle));
  if (mine.length === 0) return [];
  const open = await db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(and(notInArray(tasks.stage, [...CLOSED_STAGES]), readableBy(db, staff)));
  return mine
    .map((project) => ({
      ...project,
      openCards: open.filter((t) => t.projectId === project.id).length,
    }))
    .sort((a, b) => Number(a.state !== "active") - Number(b.state !== "active"));
}
