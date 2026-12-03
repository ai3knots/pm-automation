// What the two boards show. Reads only, for signed-in staff. Moving a card uses
// the same services as the buttons do.
import type { Db } from "../db/client";
import type { BoardDeliverableDto, BoardProjectDto } from "../lib/board";
import type { StaffDto } from "../lib/domain";
import { blockers, listDeliverables } from "./deliverables";
import { healthSummaries } from "./health";
import { getProject, listProjects } from "./projects";
import { currentVersionEvents } from "./review-state";
import { canReview } from "./reviews";
import { compareUrgency } from "./urgency";

export async function listBoardProjects(
  db: Db,
  staff: StaffDto,
  { mine = false, clientId }: { mine?: boolean; clientId?: string } = {},
): Promise<BoardProjectDto[]> {
  const projects = await listProjects(db, { clientId, mineFor: mine ? staff.id : undefined });
  const deliverables = await listDeliverables(
    db,
    projects.map((p) => p.id),
  );
  const health = await healthSummaries(
    db,
    projects.map((p) => p.id),
  );
  return projects
    .map((project) => {
      const own = deliverables.filter((d) => d.projectId === project.id);
      const blocking = blockers(own);
      return {
        project,
        bottleneck: blocking[0] ?? null,
        waiting: blocking.length,
        overdue: own.filter((d) => d.overdue).length,
        health: health.get(project.id)!,
      };
    })
    .sort(
      (a, b) =>
        // Most urgent first; projects nothing is waiting on go last.
        Number(!a.bottleneck) - Number(!b.bottleneck) ||
        (a.bottleneck && b.bottleneck ? compareUrgency(a.bottleneck, b.bottleneck) : 0) ||
        a.project.bookTitle.localeCompare(b.project.bookTitle),
    );
}

/**
 * Deliverables on one project, or on all live ones. "Mine" means I manage the
 * project or its account, or I am the follow-up owner.
 */
export async function listBoardDeliverables(
  db: Db,
  staff: StaffDto,
  { mine = false, projectId }: { mine?: boolean; projectId?: string } = {},
): Promise<BoardDeliverableDto[]> {
  const projects = projectId
    ? [await getProject(db, projectId)]
    : (await listProjects(db)).filter((p) => p.state === "active" || p.state === "on_hold");
  const byId = new Map(projects.map((p) => [p.id, p]));
  const deliverables = (
    await listDeliverables(
      db,
      projects.map((p) => p.id),
    )
  ).filter((d) => {
    if (!mine) return true;
    const { pmId, amId } = byId.get(d.projectId)!;
    return pmId === staff.id || amId === staff.id || d.ownerId === staff.id;
  });
  const events = await currentVersionEvents(
    db,
    deliverables.map((d) => d.id),
  );
  return deliverables.sort(compareUrgency).map((deliverable) => {
    const project = byId.get(deliverable.projectId)!;
    return {
      deliverable,
      bookTitle: project.bookTitle,
      canReview: canReview(staff, project.pmId),
      // The same test the review service applies to a submission.
      canSubmit:
        deliverable.status !== "with_client" &&
        deliverable.status !== "approved" &&
        deliverable.review !== "awaiting_review" &&
        (events.get(deliverable.id) ?? []).every((kind) => kind === "submitted"),
    };
  });
}
