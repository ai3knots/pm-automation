// One person's day: their projects, what is holding each up, and their tasks.
import type { Db } from "../db/client";
import { dateIn } from "../lib/dates";
import {
  type AttentionItem,
  deliverableTitle,
  type MyWorkDto,
  type StaffDto,
  type WorkProjectDto,
} from "../lib/domain";
import { managesAccounts } from "../lib/roles";
import { listProposalAlerts } from "./agent/proposals";
import { blockers, listDeliverables } from "./deliverables";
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

/**
 * For someone limited to task work: their own tasks and nothing else. Projects,
 * deliverable notes, concerns and prices are never gathered, so cannot be sent.
 */
async function getTaskWork(db: Db, staff: StaffDto, now: Date): Promise<MyWorkDto> {
  return {
    concerns: [],
    proposals: [],
    overAllowance: [],
    reviews: [],
    attention: [],
    projects: [],
    tasks: await listOpenTasksFor(db, staff.id, now),
    today: dateIn(businessTimeZone(), now),
  };
}

export async function getMyWork(db: Db, staff: StaffDto, now = new Date()): Promise<MyWorkDto> {
  if (!managesAccounts(staff.role)) return getTaskWork(db, staff, now);
  const projects = (await listProjects(db, { mineFor: staff.id })).filter(
    (p) => p.state === "active" || p.state === "on_hold",
  );
  const deliverables = await listDeliverables(
    db,
    projects.map((p) => p.id),
    { now },
  );
  const openTasks = await listOpenTasks(db);
  const myTasks = await listOpenTasksFor(db, staff.id, now);
  const today = dateIn(businessTimeZone(), now);

  // Deliverables I answer for: on projects I manage, or where I am the follow-up owner.
  const dueDeliverables: AttentionItem[] = projects.flatMap((project) => {
    const manages = project.pmId === staff.id || project.amId === staff.id;
    return blockers(deliverables.filter((d) => d.projectId === project.id))
      .filter((d) => manages || d.ownerId === staff.id)
      .flatMap((d) =>
        d.dueDate && d.dueDate <= today
          ? [
              {
                kind: "deliverable" as const,
                id: d.id,
                projectId: project.id,
                bookTitle: project.bookTitle,
                title: deliverableTitle(d),
                who: d.ownerName,
                dueDate: d.dueDate,
                overdue: d.overdue,
              },
            ]
          : [],
      );
  });
  const dueTasks: AttentionItem[] = myTasks.flatMap((t) =>
    t.dueDate && t.dueDate <= today
      ? [
          {
            kind: "task" as const,
            id: t.id,
            projectId: t.projectId,
            bookTitle: t.bookTitle,
            title: t.title,
            who: t.assigneeName,
            dueDate: t.dueDate,
            overdue: t.overdue,
          },
        ]
      : [],
  );

  return {
    concerns: await listConcernAlerts(db, staff),
    proposals: await listProposalAlerts(db, staff),
    overAllowance: await listOverAllowance(db, staff),
    reviews: await listReviewQueue(db, staff),
    attention: [...dueDeliverables, ...dueTasks].sort(compareUrgency),
    projects: projects
      .map((project) => {
        const blocking = blockers(deliverables.filter((d) => d.projectId === project.id));
        return {
          project,
          bottleneck: blocking[0] ?? null,
          otherBlockers: Math.max(blocking.length - 1, 0),
          openTasks: openTasks.filter((t) => t.projectId === project.id).length,
        };
      })
      .sort(compareWork),
    tasks: myTasks,
    today,
  };
}
