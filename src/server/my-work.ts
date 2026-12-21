// One person's day: their projects, what is holding each up, and their tasks.
import type { Db } from "../db/client";
import type { InReviewItem, MyWorkPageDto } from "../lib/account-work";
import { dateIn } from "../lib/dates";
import {
  type AttentionItem,
  isOnAccountTeam,
  type MyTaskDto,
  type StaffDto,
  type WorkProjectDto,
  workTitle,
} from "../lib/domain";
import { type Actor, can, hasFullProjectView, scopeOf } from "../lib/rbac";
import { moveRefusal } from "../lib/task-board";
import { ensureActor } from "./access";
import { listProposalAlerts } from "./agent/proposals";
import { listBriefings } from "./ai/analyst";
import { listMyBoards } from "./card-views";
import { blockers, listClientWork } from "./client-tasks";
import { listMyMentions } from "./comments";
import { listConcernAlerts } from "./health";
import { getDownlineIds } from "./org-chart";
import { listProjects } from "./projects";
import { listOpenTasks, listOpenTasksFor } from "./tasks";
import { businessTimeZone } from "./time-zone";
import { compareUrgency } from "./urgency";

// Active projects come before paused ones. Then stuck projects, most urgent first.
function compareWork(a: WorkProjectDto, b: WorkProjectDto) {
  return (
    Number(a.project.state !== "active") - Number(b.project.state !== "active") ||
    Number(!a.bottleneck) - Number(!b.bottleneck) ||
    (a.bottleneck && b.bottleneck ? compareUrgency(a.bottleneck, b.bottleneck) : 0) ||
    a.project.bookTitle.localeCompare(b.project.bookTitle)
  );
}

/** Their cards, each saying whether they may mark it completed. */
async function myCards(db: Db, actor: Actor, now: Date): Promise<MyTaskDto[]> {
  const canReview = can(actor, "projects.review");
  return (await listOpenTasksFor(db, actor.id, now)).map((task) => ({
    ...task,
    canFinish: task.client ? canReview : moveRefusal(actor, task, "completed") === null,
  }));
}

/**
 * For someone without full project view: their own cards (plus downline team open
 * cards for Dept Heads with `tasks.read: downline`), and nothing else. Client work
 * notes, concerns and prices are never gathered, so cannot be sent.
 */
async function getTaskWork(db: Db, actor: Actor, now: Date): Promise<MyWorkPageDto> {
  const ownTasks = await myCards(db, actor, now);
  let tasks = ownTasks;

  if (scopeOf(actor, "tasks.read") === "downline") {
    const downlineIds = await getDownlineIds(db, actor.id);
    if (downlineIds.length > 0) {
      const seen = new Set(ownTasks.map((t) => t.id));
      const canReview = can(actor, "projects.review");
      const teamLists = await Promise.all(
        downlineIds.map((id) => listOpenTasksFor(db, id, now)),
      );
      const extra: MyTaskDto[] = [];
      for (const list of teamLists) {
        for (const task of list) {
          if (seen.has(task.id)) continue;
          seen.add(task.id);
          extra.push({
            ...task,
            canFinish: task.client ? canReview : moveRefusal(actor, task, "completed") === null,
          });
        }
      }
      tasks = [...ownTasks, ...extra];
    }
  }

  return {
    inReview: [],
    concerns: [],
    proposals: [],
    briefings: [],
    attention: [],
    projects: [],
    tasks,
    boards: await listMyBoards(db, actor),
    mentions: await listMyMentions(db, actor),
    today: dateIn(businessTimeZone(), now),
  };
}

export async function getMyWork(
  db: Db,
  staff: Actor | StaffDto,
  now = new Date(),
): Promise<MyWorkPageDto> {
  const actor = await ensureActor(db, staff);
  if (!hasFullProjectView(actor)) return getTaskWork(db, actor, now);

  const projects = (await listProjects(db, { mineFor: actor.id }, actor)).filter(
    (p) => p.state === "active" || p.state === "on_hold",
  );
  const clientWork = await listClientWork(
    db,
    projects.map((p) => p.id),
    { now },
  );
  const openTasks = await listOpenTasks(db);
  const myTasks = await myCards(db, actor, now);
  const today = dateIn(businessTimeZone(), now);

  // Client work I answer for: on projects I manage, or on cards I own.
  const dueWork: AttentionItem[] = projects.flatMap((project) => {
    const manages = isOnAccountTeam(project, actor.id);
    return blockers(clientWork.filter((d) => d.projectId === project.id))
      .filter((d) => manages || d.ownerId === actor.id)
      .flatMap((d) =>
        d.dueDate && d.dueDate <= today
          ? [
              {
                kind: "client" as const,
                id: d.id,
                projectId: project.id,
                bookTitle: project.bookTitle,
                title: workTitle(d),
                who: d.ownerName,
                dueDate: d.dueDate,
                overdue: d.overdue,
                canFinish: true,
              },
            ]
          : [],
      );
  });
  // Client work is listed above, as what it is.
  const dueTasks: AttentionItem[] = myTasks.flatMap((t) =>
    !t.client && t.dueDate && t.dueDate <= today
      ? [
          {
            kind: "task" as const,
            id: t.id,
            projectId: t.projectId,
            bookTitle: t.bookTitle,
            title: t.title,
            who: t.ownerName,
            dueDate: t.dueDate,
            overdue: t.overdue,
            canFinish: t.canFinish,
          },
        ]
      : [],
  );

  // Back from the team and waiting for the PM or AM to check it and send it on.
  const inReview: InReviewItem[] = projects
    .filter((project) => isOnAccountTeam(project, actor.id))
    .flatMap((project) =>
      clientWork
        .filter((d) => d.projectId === project.id && !d.cancelled && (d.status === "internal_review" || d.status === "ready_to_send"))
        .map((d) => ({
          id: d.id,
          projectId: project.id,
          bookTitle: project.bookTitle,
          title: workTitle(d),
          who: d.ownerName,
          since: d.waitingSince,
        })),
    )
    .sort((a, b) => (a.since ?? "9999").localeCompare(b.since ?? "9999") || a.title.localeCompare(b.title));

  return {
    inReview,
    concerns: await listConcernAlerts(db, actor),
    proposals: await listProposalAlerts(db, actor),
    briefings: await listBriefings(db, projects.map((p) => p.id)),
    attention: [...dueWork, ...dueTasks].sort(compareUrgency),
    projects: projects
      .map((project) => {
        const blocking = blockers(clientWork.filter((d) => d.projectId === project.id));
        return {
          project,
          bottleneck: blocking[0] ?? null,
          otherBlockers: Math.max(blocking.length - 1, 0),
          openTasks: openTasks.filter((t) => t.projectId === project.id).length,
        };
      })
      .sort(compareWork),
    tasks: myTasks,
    boards: [],
    mentions: await listMyMentions(db, actor),
    today,
  };
}
