// Sending what changed here to the ERP, once somebody has switched that on.
//
// Each linked record remembers what we held when the two were last in step
// (`synced.ours`). Only a field that differs from that was changed here, so what
// an import filled in for itself is never written back. A record seen for the
// first time is only noted. An edit carries the version last read: if the ERP has
// moved on it is refused, and settled after the next read. Creations carry our
// id as theirs, so one sent twice makes nothing new. A card's comments and files
// go by talk.ts.
import { isDeepStrictEqual } from "node:util";

import { and, desc, eq, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  attachments,
  comments,
  erpLinks,
  projectMembers,
  projects,
  taskChecklists,
  taskMembers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { type CommentDoc, lineText } from "../../lib/comment-doc";
import { type ErpOurCard, type ErpOurMilestone, type ErpOurProject, type ErpSynced, priorityToErp, stageToErp, statusToErp } from "../../lib/erp";
import { descriptionForErp } from "../../lib/erp-text";
import { TASK_STAGE_LABELS, type TaskStage } from "../../lib/task-board";
import { aiUser, cardView, inForm, type People, projectView } from "./cards";
import type { ErpSnapshot, ErpSource, ErpTask, ErpUser, ErpWriter, ErpWritten } from "./client";
import { sendTalk } from "./talk";

type Project = typeof projects.$inferSelect;
type Task = typeof tasks.$inferSelect;
type Item = typeof taskChecklists.$inferSelect;
export type LinkRow = typeof erpLinks.$inferSelect;

export type Sending = {
  db: Db;
  erp: ErpSource & ErpWriter;
  people: People & { theirs: ErpUser[] };
  /** Only what was added here after this is created in the ERP. */
  since: Date;
  now: Date;
  sent: number;
  errors: string[];
};

// Not as text: the database does not keep the order of an object's keys.
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a ?? null, b ?? null);

/** The answer's record, or an error saying what the ERP refused. */
export function took<T>(answer: ErpWritten<T>): T | null {
  if (answer.ok) return answer.data;
  // Somebody changed it there since we read it. The next read settles who wins.
  if (answer.code === "stale_record") return null;
  throw new Error(`${answer.message} (${answer.code})`);
}

export const ourCard = (task: Task, memberIds: string[]): ErpOurCard => ({
  title: task.title,
  description: descriptionForErp(task.descriptionDoc, task.description),
  stage: task.stage,
  priority: task.priority,
  startDate: task.startDate,
  dueDate: task.dueDate,
  estimatedHours: task.estimatedHours,
  ownerId: task.assigneeId,
  memberIds: memberIds.filter((id) => id !== task.assigneeId).sort(),
  archived: task.archivedAt !== null,
});

export const ourProject = (project: Project, memberIds: string[]): ErpOurProject => ({
  state: project.state,
  startDate: project.startDate,
  endDate: project.endDate,
  memberIds: [...new Set([...memberIds, ...[project.pmId, project.amId].filter((id): id is string => !!id)])].sort(),
});

const hours = (value: number) => Math.max(1, Math.round(value));

const stageName = (stage: TaskStage) => TASK_STAGE_LABELS[stage].toLowerCase();

const ourItem = (item: Item) => ({ title: item.title, done: item.completedAt !== null });

/** Our staff, by the ERP's number for them. Someone it does not know, or has disabled, is left out. */
export function theirIds(people: Sending["people"]) {
  const active = new Set(people.theirs.filter((user) => user.is_active).map((user) => user.id));
  return new Map([...people.matched].flatMap(([erpId, staff]) => (active.has(erpId) ? [[staff.id, erpId] as const] : [])));
}

/** The ERP's number for the user the AI writes as. */
export const aiId = (run: Sending) => aiUser(run.erp, run.people.theirs)?.id;

/** Whoever last changed the card here, if the ERP knows them. The AI has a user of its own there. */
async function changedBy(run: Sending, taskId: string) {
  const [last] = await run.db
    .select({ by: timelineEntries.recordedByStaffId, type: timelineEntries.recordedByType })
    .from(timelineEntries)
    // Not a call it logged on the card: only a change to the card itself.
    .where(and(eq(timelineEntries.taskId, taskId), eq(timelineEntries.kind, "record_change")))
    .orderBy(desc(timelineEntries.occurredAt), desc(timelineEntries.recordedAt))
    .limit(1);
  if (last?.type === "ai") return aiId(run);
  return last?.by ? theirIds(run.people).get(last.by) : undefined;
}

export async function save(db: Db, row: LinkRow, synced: ErpSynced, version: string | null, now: Date) {
  row.synced = synced;
  row.version = version;
  await db.update(erpLinks).set({ synced, version, syncedAt: now }).where(eq(erpLinks.id, row.id));
}

async function sendProject(run: Sending, row: LinkRow, project: Project, members: string[]) {
  const ours = ourProject(project, members);
  const base = row.synced?.ours as ErpOurProject | undefined;
  if (!base) return save(run.db, row, { ...row.synced, ours }, row.version, run.now);
  if (same(ours, base)) return;

  const view = row.synced?.view as ReturnType<typeof projectView> | undefined;
  const body: Record<string, unknown> = {};
  if (ours.state !== base.state && ours.state !== view?.state) body.status = statusToErp(ours.state);
  if (ours.startDate !== base.startDate || ours.endDate !== base.endDate) {
    // Both together: the ERP checks one against the other.
    if (ours.startDate !== view?.startDate || ours.endDate !== view?.endDate) {
      body.start_date = ours.startDate;
      body.end_date = ours.endDate;
    }
  }

  let version = row.version;
  if (Object.keys(body).length > 0) {
    const written = took(
      await run.erp.write<ErpSnapshot["project"]>("PATCH", `/projects/${row.erpId}`, {
        ...body,
        ...(version && { expected_version: version }),
      }),
    );
    if (!written) return save(run.db, row, { ...row.synced, stale: true }, row.version, run.now);
    version = written.version;
    run.sent++;
  }

  // People are only ever added, as in the other direction.
  const ids = theirIds(run.people);
  const joined = ours.memberIds.filter((id) => !base.memberIds.includes(id) && !view?.memberIds.includes(id));
  for (const staffId of joined) {
    const userId = ids.get(staffId);
    if (userId === undefined) continue;
    took(await run.erp.write("PUT", `/projects/${row.erpId}/members/${userId}`));
    run.sent++;
  }

  const now = view && {
    ...view,
    ...(body.status !== undefined && { state: ours.state }),
    ...(body.start_date !== undefined && { startDate: ours.startDate }),
    ...(body.end_date !== undefined && { endDate: ours.endDate }),
    memberIds: [...new Set([...view.memberIds, ...joined.filter((id) => ids.has(id))])].sort(),
  };
  await save(run.db, row, { ...row.synced, view: now, ours }, version, run.now);
}

/** A card the ERP already has: its fields, then its stage, then who else is on it. */
async function sendCard(
  run: Sending,
  row: LinkRow,
  task: Task,
  members: string[],
  stages: () => Promise<{ id: number; name: string }[]>,
) {
  const ours = ourCard(task, members);
  const kept = row.synced?.ours as ErpOurCard | undefined;
  if (!kept) return save(run.db, row, { ...row.synced, ours }, row.version, run.now);
  if (same(ours, kept)) return;

  const base = inForm(kept);
  const seen = row.synced?.view as ReturnType<typeof cardView> | undefined;
  const view = seen && inForm(seen);
  const ids = theirIds(run.people);
  const changed = (field: keyof ErpOurCard) => !same(ours[field], base[field]);
  const body: Record<string, unknown> = {};
  if (changed("title") && ours.title !== view?.title) body.name = ours.title.slice(0, 191);
  if (changed("description") && ours.description !== view?.description) body.description = ours.description;
  if (changed("priority") && ours.priority !== view?.priority) body.priority = priorityToErp(ours.priority);
  if (changed("startDate") || changed("dueDate")) {
    if (ours.startDate !== view?.startDate || ours.dueDate !== view?.dueDate) {
      body.start_date = ours.startDate;
      body.end_date = ours.dueDate;
    }
  }
  if (changed("estimatedHours") && hours(ours.estimatedHours) !== view?.estimatedHours) {
    body.estimated_hours = hours(ours.estimatedHours);
  }
  if (changed("ownerId") && ours.ownerId !== view?.ownerId && ids.has(ours.ownerId)) body.owner_id = ids.get(ours.ownerId);

  const author = await changedBy(run, task.id);
  const apply = async (method: "PATCH" | "POST" | "PUT" | "DELETE", path: string, sending?: Record<string, unknown>) => {
    const written = took(await run.erp.write<ErpTask>(method, path, sending, author));
    if (!written) {
      await save(run.db, row, { ...row.synced, stale: true }, row.version, run.now);
      return false;
    }
    run.sent++;
    // Kept at once, so that a later step failing does not leave an old version behind.
    await save(run.db, row, { ...row.synced, view: cardView(written, run.people.matched) }, written.version, run.now);
    return true;
  };
  const expected = () => row.version && { expected_version: row.version };

  if (Object.keys(body).length > 0) {
    if (!(await apply("PATCH", `/tasks/${row.erpId}`, { ...body, ...expected() }))) return;
  }

  // Archived here is Cancelled there.
  if (changed("stage") || changed("archived")) {
    const target = ours.archived ? "cancelled" : stageToErp(ours.stage);
    if (target !== view?.stage) {
      const stage = (await stages()).find((s) => s.name.trim().toLowerCase() === stageName(target));
      if (!stage) throw new Error(`The ERP has no "${stageName(target)}" stage`);
      if (!(await apply("POST", `/tasks/${row.erpId}/stage`, { stage_id: stage.id, ...expected() }))) return;
    }
  }

  const known = view?.memberIds ?? [];
  for (const staffId of ours.memberIds.filter((id) => !base.memberIds.includes(id) && !known.includes(id))) {
    const userId = ids.get(staffId);
    if (userId !== undefined) await apply("PUT", `/tasks/${row.erpId}/assignees/${userId}`);
  }
  for (const staffId of base.memberIds.filter((id) => !ours.memberIds.includes(id) && known.includes(id) && id !== ours.ownerId)) {
    const userId = ids.get(staffId);
    if (userId !== undefined) await apply("DELETE", `/tasks/${row.erpId}/assignees/${userId}`);
  }

  await save(run.db, row, { ...row.synced, ours }, row.version, run.now);
}

/** A card added here that the ERP does not have yet. */
async function createCard(
  run: Sending,
  projectLink: LinkRow,
  task: Task,
  members: string[],
  stages: () => Promise<{ id: number; name: string }[]>,
) {
  const ids = theirIds(run.people);
  const ours = ourCard(task, members);
  const target = stageName(stageToErp(task.stage));
  const stage = (await stages()).find((s) => s.name.trim().toLowerCase() === target);
  const others = ours.memberIds.flatMap((id) => ids.get(id) ?? []);
  const answer = await run.erp.write<ErpTask>("POST", "/tasks", {
      project_id: projectLink.erpId,
      name: task.title.slice(0, 191),
      description: ours.description,
      priority: priorityToErp(task.priority),
      start_date: task.startDate,
      end_date: task.dueDate,
      estimated_hours: hours(task.estimatedHours),
      external_id: task.id,
      ...(ids.has(task.assigneeId) && { owner_id: ids.get(task.assigneeId) }),
      ...(others.length > 0 && { assignee_ids: others }),
      ...(stage && { stage_id: stage.id }),
  }, task.createdById ? ids.get(task.createdById) : undefined);
  // Sent before, and the answer lost: the ERP says which card it made.
  const existing = !answer.ok && answer.code === "external_id_exists" ? Number(answer.details?.id) : null;
  const card = existing ? null : took(answer);
  const erpId = existing ?? card?.id;
  if (!erpId) return null;

  const [row] = await run.db
    .insert(erpLinks)
    .values({
      kind: "card",
      localId: task.id,
      erpId,
      projectId: projectLink.projectId,
      version: card?.version ?? null,
      synced: { ours, ...(card && { view: cardView(card, run.people.matched) }) },
      syncedAt: run.now,
    })
    .onConflictDoNothing()
    .returning();
  run.sent++;
  return row ?? null;
}

/** The roadmap date of a piece of client work. Null where there is none to show. */
export function ourMilestone(task: Task): ErpOurMilestone | null {
  const { clientType, startDate, dueDate, stage } = task;
  if (!clientType || !startDate || !dueDate || task.archivedAt || stage === "cancelled") return null;
  const status = stage === "completed" || stage === "published" ? "complete" : stage === "on_hold" ? "on_hold" : "in_progress";
  return { title: task.title.slice(0, 191), startDate, dueDate, status };
}

/** Kept in step one way only: what is changed on a milestone there is not read. */
async function sendMilestone(run: Sending, projectLink: LinkRow, task: Task, links: LinkRow[]) {
  const found = links.find((l) => l.kind === "milestone" && l.localId === task.id);
  if (found?.synced?.gone) return;
  const ours = ourMilestone(task);
  if (!ours) {
    if (!found) return;
    const answer = await run.erp.write("DELETE", `/milestones/${found.erpId}`);
    // Already taken off there as well.
    if (!answer.ok && answer.status !== 404) took(answer);
    await run.db.delete(erpLinks).where(eq(erpLinks.id, found.id));
    run.sent++;
    return;
  }
  const base = found?.synced?.ours as ErpOurMilestone | undefined;
  if (found && same(ours, base)) return;

  const done = ours.status === "complete";
  const body = {
    title: ours.title,
    status: ours.status,
    start_date: ours.startDate,
    due_date: ours.dueDate,
    // Only as the work is finished or reopened, so what was noted there stays.
    ...(done !== (base?.status === "complete") && { progress: done ? 100 : 0 }),
  };
  const author = await changedBy(run, task.id);
  if (found) {
    const answer = await run.erp.write("PATCH", `/milestones/${found.erpId}`, body, author);
    // Deleted there: it is not made again.
    if (!answer.ok && answer.status === 404) {
      return save(run.db, found, { ...found.synced, gone: true }, null, run.now);
    }
    took(answer);
    await save(run.db, found, { ...found.synced, ours }, null, run.now);
    run.sent++;
    return;
  }
  const answer = await run.erp.write<{ id: number }>(
    "POST",
    `/projects/${projectLink.erpId}/milestones`,
    { ...body, external_id: task.id },
    author,
  );
  const existing = !answer.ok && answer.code === "external_id_exists" ? Number(answer.details?.id) : null;
  const erpId = existing ?? took(answer)?.id;
  if (!erpId) return;
  await run.db
    .insert(erpLinks)
    // Found again from an earlier try, what it holds is not known: the next round writes it.
    .values({ kind: "milestone", localId: task.id, erpId, projectId: task.projectId, synced: existing ? {} : { ours }, syncedAt: run.now })
    .onConflictDoNothing();
  run.sent++;
}

async function sendChecklist(run: Sending, card: LinkRow, task: Task, items: Item[], links: LinkRow[]) {
  for (const item of items.filter((i) => i.taskId === task.id)) {
    const ours = ourItem(item);
    const body = { name: ours.title.slice(0, 191), is_done: ours.done };
    const found = links.find((l) => l.localId === item.id);
    if (found) {
      const base = found.synced?.ours as typeof ours | undefined;
      // The card is remembered so that removing the item here can be passed on.
      const agreed = { ...found.synced, ours, card: card.erpId };
      if (!base || same(ours, base) || same(ours, found.synced?.checklist)) {
        if (!same(found.synced?.ours, ours) || found.synced?.card !== card.erpId) await save(run.db, found, agreed, null, run.now);
        continue;
      }
      took(await run.erp.write("PATCH", `/tasks/${card.erpId}/checklist/${found.erpId}`, body));
      await save(run.db, found, { ...agreed, checklist: ours }, null, run.now);
      run.sent++;
      continue;
    }
    if (item.createdAt <= run.since) continue;
    const answer = await run.erp.write<{ id: number }>("POST", `/tasks/${card.erpId}/checklist`, { ...body, external_id: item.id });
    const existing = !answer.ok && answer.code === "external_id_exists" ? Number(answer.details?.id) : null;
    const erpId = existing ?? took(answer)?.id;
    if (!erpId) continue;
    await run.db
      .insert(erpLinks)
      .values({
        kind: "checklist",
        localId: item.id,
        erpId,
        projectId: card.projectId,
        synced: { checklist: ours, ours, card: card.erpId },
        syncedAt: run.now,
      })
      .onConflictDoNothing();
    run.sent++;
  }
}

/** Items taken off a card here. */
async function sendRemovals(run: Sending, items: Item[], links: LinkRow[]) {
  const here = new Set(items.map((i) => i.id));
  for (const link of links) {
    const { card, gone } = link.synced ?? {};
    if (here.has(link.localId) || gone || !card) continue;
    const answer = await run.erp.write("DELETE", `/tasks/${card}/checklist/${link.erpId}`);
    // Already taken off there as well.
    if (!answer.ok && answer.status !== 404) took(answer);
    await run.db.delete(erpLinks).where(eq(erpLinks.id, link.id));
    run.sent++;
  }
}

/** One round over every imported project. A failure on one record does not stop the rest. */
export async function sendErp(run: Sending) {
  const links = await run.db.select().from(erpLinks);
  let list: Promise<{ id: number; name: string }[]> | undefined;
  const stages = () => (list ??= run.erp.stages());
  const attempt = async (what: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      console.error(error);
      run.errors.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  for (const projectLink of links.filter((l) => l.kind === "project" && !l.synced?.gone)) {
    const [project] = await run.db.select().from(projects).where(eq(projects.id, projectLink.projectId));
    if (!project || project.archivedAt) continue;
    const mine = links.filter((l) => l.projectId === project.id);
    const [members, cards] = await Promise.all([
      run.db.select().from(projectMembers).where(eq(projectMembers.projectId, project.id)),
      run.db.select().from(tasks).where(eq(tasks.projectId, project.id)),
    ]);
    const ids = cards.map((t) => t.id);
    const [onCards, items] = ids.length
      ? await Promise.all([
          run.db.select().from(taskMembers).where(inArray(taskMembers.taskId, ids)),
          run.db.select().from(taskChecklists).where(inArray(taskChecklists.taskId, ids)),
        ])
      : [[], [] as Item[]];
    const membersOf = (taskId: string) => onCards.filter((m) => m.taskId === taskId).map((m) => m.staffId);

    await attempt(`ERP project #${projectLink.erpId}`, () =>
      sendProject(run, projectLink, project, members.map((m) => m.staffId)),
    );
    const checklist = mine.filter((l) => l.kind === "checklist");
    for (const task of cards) {
      let row = mine.find((l) => l.kind === "card" && l.localId === task.id);
      if (row?.synced?.gone) continue;
      await attempt(`Card "${task.title}"`, async () => {
        if (row) await sendCard(run, row, task, membersOf(task.id), stages);
        else if (!task.internal && !task.archivedAt && task.createdAt > run.since) {
          row = (await createCard(run, projectLink, task, membersOf(task.id), stages)) ?? undefined;
        }
        if (row) {
          await sendChecklist(run, row, task, items, checklist);
          await sendTalk(run, row, task, mine);
          await sendMilestone(run, projectLink, task, mine);
        }
      });
    }
    await attempt(`ERP project #${projectLink.erpId} checklists`, () => sendRemovals(run, items, checklist));
  }
}

/** Notes what we hold now, so that switching on sends only what changes from here. */
export async function noteFromHere(db: Db, now = new Date()) {
  await db.transaction(async (tx) => {
    const links = await tx.select().from(erpLinks);
    if (links.length === 0) return;
    const projectIds = [...new Set(links.map((l) => l.projectId))];
    const [books, members, cards] = await Promise.all([
      tx.select().from(projects).where(inArray(projects.id, projectIds)),
      tx.select().from(projectMembers).where(inArray(projectMembers.projectId, projectIds)),
      tx.select().from(tasks).where(inArray(tasks.projectId, projectIds)),
    ]);
    const ids = cards.map((t) => t.id);
    const [onCards, items] = ids.length
      ? await Promise.all([
          tx.select().from(taskMembers).where(inArray(taskMembers.taskId, ids)),
          tx.select().from(taskChecklists).where(inArray(taskChecklists.taskId, ids)),
        ])
      : [[], [] as Item[]];
    const [said, files] = ids.length
      ? await Promise.all([
          tx.select().from(comments).where(inArray(comments.taskId, ids)),
          tx.select().from(attachments).where(inArray(attachments.taskId, ids)),
        ])
      : [[], []];
    for (const link of links) {
      let synced: ErpSynced | null = null;
      if (link.kind === "comment" || link.kind === "file") {
        if (!link.synced?.mine) continue;
        const comment = said.find((c) => c.id === link.localId);
        const file = files.find((f) => f.id === link.localId);
        // Taken down while nothing was being sent: it stays in the ERP.
        const gone = link.kind === "comment" ? !comment || !!comment.deletedAt : !!file?.removedAt;
        const ours = comment && lineText(comment.body as CommentDoc);
        await save(tx, link, { ...link.synced, ...(ours !== undefined && { ours }), ...(gone && { gone }) }, link.version, now);
        continue;
      }
      if (link.kind === "milestone") {
        const task = cards.find((t) => t.id === link.localId);
        const ours = task && ourMilestone(task);
        // Its date was taken off while nothing was being sent: it stays in the ERP.
        await save(tx, link, ours ? { ...link.synced, ours } : { ...link.synced, gone: true }, null, now);
        continue;
      }
      if (link.kind === "project") {
        const project = books.find((p) => p.id === link.localId);
        if (project) {
          const on = members.filter((m) => m.projectId === project.id).map((m) => m.staffId);
          synced = { ...link.synced, ours: ourProject(project, on) };
        }
      } else if (link.kind === "card") {
        const task = cards.find((t) => t.id === link.localId);
        if (task) synced = { ...link.synced, ours: ourCard(task, onCards.filter((m) => m.taskId === task.id).map((m) => m.staffId)) };
      } else if (link.kind === "checklist") {
        const item = items.find((i) => i.id === link.localId);
        const card = item && links.find((l) => l.kind === "card" && l.localId === item.taskId);
        // Taken off here while nothing was being sent: it stays on the ERP's card.
        synced = item ? { ...link.synced, ours: ourItem(item), card: card?.erpId } : { ...link.synced, gone: true };
      }
      if (synced) await save(tx, link, synced, link.version, now);
    }
  });
}
