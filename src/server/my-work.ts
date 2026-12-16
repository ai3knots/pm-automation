// One person's day: their projects, what is holding each up, and their tasks.
import type { Db } from "../db/client";
import type { InReviewItem, MyWorkPageDto } from "../lib/account-work";
import { dateIn } from "../lib/dates";
import {
  type AttentionItem,
  workTitle,
  isOnAccountTeam,
  type MyTaskDto,
  type StaffDto,
  type WorkProjectDto,
} from "../lib/domain";
import { managesAccounts } from "../lib/roles";
import { moveRefusal } from "../lib/task-board";
import { listProposalAlerts } from "./agent/proposals";
import { listBriefings } from "./ai/analyst";
import { listMyBoards } from "./card-views";
import { listMyMentions } from "./comments";
import { blockers, listClientWork } from "./client-tasks";
import { listConcernAlerts } from "./health";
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
async function myCards(db: Db, staff: StaffDto, now: Date): Promise<MyTaskDto[]> {
  return (await listOpenTasksFor(db, staff.id, now)).map((task) => ({
    ...task,
    canFinish: task.client ? managesAccounts(staff.role) : moveRefusal(staff, task, "completed") === null,
  }));
}

/**
 * For someone limited to task work: their own cards, the names of the projects
 * they are on, and nothing else. Client work notes, concerns and prices are never
 * gathered, so cannot be sent.
 */
async function getTaskWork(db: Db, staff: StaffDto, now: Date): Promise<MyWorkPageDto> {
  return {
    inReview: [],
    concerns: [],
    proposals: [],
    briefings: [],
    attention: [],
    projects: [],
    tasks: await myCards(db, staff, now),
    boards: await listMyBoards(db, staff),
    mentions: await listMyMentions(db, staff),
    today: dateIn(businessTimeZone(), now),
  };
}

export async function getMyWork(db: Db, staff: StaffDto, now = new Date()): Promise<MyWorkPageDto> {
  if (!managesAccounts(staff.role)) return getTaskWork(db, staff, now);
  const projects = (await listProjects(db, { mineFor: staff.id })).filter(
    (p) => p.state === "active" || p.state === "on_hold",
  );
  const clientWork = await listClientWork(
    db,
    projects.map((p) => p.id),
    { now },
  );
  const openTasks = await listOpenTasks(db);
  const myTasks = await myCards(db, staff, now);
  const today = dateIn(businessTimeZone(), now);

  // Client work I answer for: on projects I manage, or on cards I own.
  const dueWork: AttentionItem[] = projects.flatMap((project) => {
    const manages = isOnAccountTeam(project, staff.id);
    return blockers(clientWork.filter((d) => d.projectId === project.id))
      .filter((d) => manages || d.ownerId === staff.id)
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
    .filter((project) => isOnAccountTeam(project, staff.id))
    .flatMap((project) =>
      clientWork
        .filter((d) => d.projectId === project.id && !d.cancelled && d.status === "internal_review")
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
    concerns: await listConcernAlerts(db, staff),
    proposals: await listProposalAlerts(db, staff),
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
    mentions: await listMyMentions(db, staff),
    today,
  };
}
