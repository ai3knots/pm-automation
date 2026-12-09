// One person's day: their projects, what is holding each up, and their tasks.
import type { Db } from "../db/client";
import { dateIn } from "../lib/dates";
import {
  type AttentionItem,
  workTitle,
  isOnAccountTeam,
  type MyTaskDto,
  type MyWorkDto,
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
import { listReviewQueue } from "./reviews";
import { listOverAllowance } from "./revision-work";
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
    // Client work is finished only by recording the client's approval.
    canFinish: task.client === null && moveRefusal(staff, task, "completed") === null,
  }));
}

/**
 * For someone limited to task work: their own cards, the names of the projects
 * they are on, and nothing else. Client work notes, concerns and prices are never
 * gathered, so cannot be sent.
 */
async function getTaskWork(db: Db, staff: StaffDto, now: Date): Promise<MyWorkDto> {
  return {
    concerns: [],
    proposals: [],
    briefings: [],
    overAllowance: [],
    reviews: [],
    attention: [],
    projects: [],
    tasks: await myCards(db, staff, now),
    boards: await listMyBoards(db, staff),
    mentions: await listMyMentions(db, staff),
    today: dateIn(businessTimeZone(), now),
  };
}

export async function getMyWork(db: Db, staff: StaffDto, now = new Date()): Promise<MyWorkDto> {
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
                canFinish: false,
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

  return {
    concerns: await listConcernAlerts(db, staff),
    proposals: await listProposalAlerts(db, staff),
    briefings: await listBriefings(db, projects.map((p) => p.id)),
    overAllowance: await listOverAllowance(db, staff),
    reviews: await listReviewQueue(db, staff),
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
