// Following what changes in the ERP, for the projects imported here, and bringing
// in new ones once somebody has switched that on. The change log says which
// projects to look at; each is then compared with what the ERP held last time.
// Once that is switched on too, what changed here is then sent (send.ts).
//
// The most recent change wins, field by field. Client approval steps are the
// exception: they are only ever recorded here. Nothing is deleted for good on the
// ERP's say-so, and what is replaced stays in the card's history.
import { isDeepStrictEqual } from "node:util";

import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  attachments,
  commentMentions,
  comments,
  erpLinks,
  erpState,
  projectMembers,
  projects,
  type RecordChange,
  staffUsers,
  taskChecklists,
  taskMembers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { fileRefusal } from "../../lib/attachments";
import { type CommentDoc, lineText, plainText } from "../../lib/comment-doc";
import { dateIn } from "../../lib/dates";
import type { StaffDto } from "../../lib/domain";
import { type CardView, decide, type ErpArrivals, type ErpSyncResult, type ErpSynced, type ProjectView } from "../../lib/erp";
import { descriptionForErp, descriptionFromErp } from "../../lib/erp-text";
import { generateKeyBetween } from "../../lib/fractional-index";
import { TASK_PRIORITY_LABELS, TASK_STAGE_LABELS, type TaskStage } from "../../lib/task-board";
import { removeStoredFile, storeFile } from "../attachment-store";
import { notify } from "../notifications";
import { joinProject } from "../project-access";
import { waitingAfter } from "../tasks";
import { businessTimeZone } from "../time-zone";
import {
  cardView,
  commentBody,
  inForm,
  insertCard,
  insertChecklistItem,
  insertComment,
  insertFile,
  linker,
  managerOf,
  matchStaff,
  MAX_TEXT,
  type People,
  projectView,
  type Staff,
  type StoredFile,
} from "./cards";
import { noteSales } from "./sales";
import type { ErpEvent, ErpSnapshot, ErpSource, ErpTask, ErpWriter } from "./client";
import { importProject } from "./import";
import { noteFromHere, sendErp } from "./send";

const FULL_CHECK_MS = 24 * 60 * 60 * 1000;
const MAX_PAGES = 20;

/** Steps only a person here may take on client work: each one says something about the client. */
const CLIENT_STEPS: TaskStage[] = ["waiting", "ready", "completed", "published"];

const CARD_FIELDS = ["title", "description", "stage", "priority", "startDate", "dueDate", "estimatedHours", "ownerId"] as const;
const PROJECT_FIELDS = ["state", "startDate", "endDate", "pmId"] as const;

const LABELS: Record<string, string> = {
  title: "Name",
  description: "Description",
  stage: "Stage",
  priority: "Priority",
  startDate: "Start date",
  dueDate: "End date",
  estimatedHours: "Estimated hours",
  ownerId: "Owner",
  state: "Status",
  endDate: "End date",
  pmId: "PM",
};

/** The ERP's names for what its events say changed, as ours. */
const EVENT_FIELDS: Record<string, string> = {
  name: "title",
  description: "description",
  priority: "priority",
  start_date: "startDate",
  end_date: "dueDate",
  estimated_hours: "estimatedHours",
};

type Project = typeof projects.$inferSelect;
type Task = typeof tasks.$inferSelect;
type LinkRow = typeof erpLinks.$inferSelect;
type Edit = { at: Date; by: string | null };
type Run = { db: Db; erp: ErpSource; people: People; now: Date; changes: number };

const link = (tx: Db, row: LinkRow, synced: ErpSynced, version: string | null, now: Date) =>
  tx.update(erpLinks).set({ synced, version, syncedAt: now }).where(eq(erpLinks.id, row.id));

/** An entry in a project's history that no person made. */
async function record(run: Run, tx: Db, projectId: string, taskId: string | null, summary: string, changes?: RecordChange[]) {
  run.changes++;
  await tx.insert(timelineEntries).values({
    projectId,
    taskId,
    occurredAt: run.now,
    recordedByType: "system",
    kind: "record_change",
    summary: `From the ERP: ${summary}`,
    changes,
  });
}

/** Rings someone's bell about a card or project. The same news is told once. */
async function tell(tx: Db, staffId: string, project: Project, task: { id: string; title: string } | null, text: string, key: string) {
  await notify(tx, {
    recipientId: staffId,
    actorType: "system",
    kind: "erp_update",
    title: `${task?.title ?? project.bookTitle}: ${text}`,
    body: project.bookTitle,
    href: task ? `/projects/${project.id}/tasks/${task.id}` : `/projects/${project.id}`,
    entityType: task ? "task" : "project",
    entityId: task?.id ?? project.id,
    dedupeKey: `erp-${key}`,
  });
}

/** Who last set each field here, and when. What the ERP brought does not count. */
async function editsHere(db: Db, projectId: string) {
  const rows = await db
    .select({ changes: timelineEntries.changes, at: timelineEntries.occurredAt, by: timelineEntries.recordedByStaffId })
    .from(timelineEntries)
    .where(
      and(eq(timelineEntries.projectId, projectId), ne(timelineEntries.recordedByType, "system"), isNotNull(timelineEntries.changes)),
    )
    .orderBy(desc(timelineEntries.occurredAt));
  const last = new Map<string, Edit>();
  for (const row of rows) {
    for (const change of row.changes ?? []) {
      const field = change.field === "assigneeId" ? "ownerId" : change.field;
      const key = `${change.entityId}.${field}`;
      if (!last.has(key)) last.set(key, { at: row.at, by: row.by });
    }
  }
  return (id: string, field: string) => last.get(`${id}.${field}`);
}

/** When the ERP changed each field, as far as its events say. */
function theirTimes(events: ErpEvent[], taskId: number | null) {
  const times = new Map<string, Date>();
  for (const event of events) {
    if (event.resource.task_id !== taskId) continue;
    const at = new Date(event.occurred_at);
    const fields =
      event.type === "task.stage_changed"
        ? ["stage"]
        : event.type === "task.assignees_changed"
          ? ["ownerId"]
          : event.type === "task.updated"
            ? Object.keys(event.changes ?? {}).flatMap((name) => EVENT_FIELDS[name] ?? [])
            : event.type === "project.updated"
              ? Object.keys(event.changes ?? {}).flatMap((name) =>
                  name === "status" ? ["state"] : name === "start_date" ? ["startDate"] : name === "end_date" ? ["endDate"] : [],
                )
              : [];
    for (const field of fields) if (!times.has(field) || times.get(field)! < at) times.set(field, at);
  }
  return times;
}

function shown(field: string, value: unknown, names: Map<string, string>) {
  if (value === null || value === undefined) return null;
  if (field === "stage") return TASK_STAGE_LABELS[value as TaskStage];
  if (field === "priority") return TASK_PRIORITY_LABELS[value as keyof typeof TASK_PRIORITY_LABELS];
  if (field === "state") return String(value).replace("_", " ");
  if (field === "ownerId" || field === "pmId") return names.get(String(value)) ?? "someone";
  return String(value);
}

const sentence = (field: string, from: unknown, to: unknown, names: Map<string, string>) =>
  `${LABELS[field].toLowerCase()} changed from ${shown(field, from, names) ?? "nothing"} to ${shown(field, to, names) ?? "nothing"}`;

/** A description as a person reads it. */
function wordsOf(description: unknown) {
  const doc = typeof description === "string" ? descriptionFromErp(description, MAX_TEXT) : null;
  return doc && lineText(doc);
}

/** What was taken from the ERP. A replaced description is written out in full, last, so it is not lost. */
function applied<F extends string>(fields: F[], from: Record<F, unknown>, to: Record<F, unknown>, names: Map<string, string>) {
  const said = fields.filter((f) => f !== "description").map((f) => sentence(f, from[f], to[f], names));
  if (fields.includes("description" as F)) {
    const was = from["description" as F];
    said.push(was ? `description rewritten. It was: ${wordsOf(was)}` : "description added");
  }
  return said.join(", ");
}

/** A newer change of ours stands. What the ERP says is written down. */
const kept = (field: string, ours: unknown, theirs: unknown, names: Map<string, string>) =>
  field === "description"
    ? `description rewritten there. Ours is kept, as it was changed here later. Theirs: ${wordsOf(theirs) ?? "nothing"}`
    : `${sentence(field, ours, theirs, names)} there. Ours is kept, as it was changed here later`;

const changeOf = (entity: RecordChange["entity"], id: string, field: string, from: unknown, to: unknown): RecordChange => ({
  entity,
  entityId: id,
  field: field === "ownerId" ? "assigneeId" : field,
  from: field === "description" || from === null ? null : String(from),
  to: field === "description" || to === null ? null : String(to),
});

async function staffNames(db: Db) {
  const rows = await db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers);
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function followProject(run: Run, tx: Db, project: Project, row: LinkRow, snapshot: ErpSnapshot, events: ErpEvent[]) {
  const { manager } = await managerOf(tx, snapshot.project.project_manager, run.people.matched);
  const theirs = projectView(snapshot.project, run.people.matched, manager);
  const base = row.synced?.view as ProjectView | undefined;
  const edits = await editsHere(tx, project.id);
  const times = theirTimes(events, null);
  const fallback = snapshot.project.last_activity_at ? new Date(snapshot.project.last_activity_at) : undefined;
  const ours = { state: project.state, startDate: project.startDate, endDate: project.endDate, pmId: project.pmId };
  const { take, keep } = decide(PROJECT_FIELDS, {
    theirs,
    base,
    ours,
    oursAt: (field) => edits(project.id, field)?.at,
    theirsAt: (field) => times.get(field) ?? fallback,
  });

  const next = { ...ours, ...Object.fromEntries(take.map((field) => [field, theirs[field]])) };
  const taken = next.startDate && next.endDate && next.endDate < next.startDate ? take.filter((f) => f !== "startDate" && f !== "endDate") : take;
  const names = await staffNames(tx);
  if (taken.length > 0) {
    await tx
      .update(projects)
      .set(Object.fromEntries(taken.map((field) => [field, theirs[field]])) as Partial<Pick<Project, "state" | "startDate" | "endDate" | "pmId">>)
      .where(eq(projects.id, project.id));
    await record(
      run,
      tx,
      project.id,
      null,
      applied(taken, ours, theirs, names),
      taken.map((f) => changeOf("project", project.id, f, ours[f], theirs[f])),
    );
  }
  for (const field of keep) {
    await record(run, tx, project.id, null, kept(field, ours[field], theirs[field], names));
  }

  // What stays ours is a change still to be passed to the ERP.
  const sentBefore = row.synced?.ours as Record<string, unknown> | undefined;
  const owed = sentBefore && { ...sentBefore, ...Object.fromEntries(keep.filter((f) => f !== "pmId").map((f) => [f, theirs[f]])) };

  // People are only ever added: taking someone off a team here is a person's call.
  const added = theirs.memberIds.filter((id) => !(base?.memberIds ?? []).includes(id));
  if (added.length > 0) await tx.insert(projectMembers).values(added.map((staffId) => ({ projectId: project.id, staffId }))).onConflictDoNothing();

  if (!isDeepStrictEqual(base, theirs) || row.version !== snapshot.project.version || row.synced?.gone || row.synced?.stale) {
    await link(tx, row, { view: theirs, ...(owed && { ours: owed as ErpSynced["ours"] }) }, snapshot.project.version, run.now);
  }
  return { manager, pmId: (taken.includes("pmId") ? theirs.pmId : project.pmId) ?? project.createdById };
}

async function followCard(
  run: Run,
  tx: Db,
  project: Project,
  pmId: string | null,
  row: LinkRow,
  card: ErpTask,
  task: Task,
  events: ErpEvent[],
) {
  const theirs = cardView(card, run.people.matched);
  const seen = row.synced?.view as CardView | undefined;
  const base = seen && inForm(seen);
  const edits = await editsHere(tx, project.id);
  const times = theirTimes(events, card.id);
  const fallback = card.last_activity_at ? new Date(card.last_activity_at) : undefined;
  const ours = {
    title: task.title,
    description: descriptionForErp(task.descriptionDoc, task.description),
    // Published is ours alone: the ERP can only call it Completed.
    stage: task.stage === "published" && theirs.stage === "completed" ? theirs.stage : task.stage,
    priority: task.priority,
    startDate: task.startDate,
    dueDate: task.dueDate,
    estimatedHours: task.estimatedHours,
    ownerId: task.assigneeId,
  };
  const { take, keep } = decide(CARD_FIELDS, {
    theirs,
    base,
    ours,
    oursAt: (field) => edits(task.id, field)?.at,
    theirsAt: (field) => times.get(field) ?? fallback,
  });
  const names = await staffNames(tx);
  const about = { id: task.id, title: task.title };

  let taken = take;
  if (task.clientType && theirs.stage && taken.includes("stage") && (CLIENT_STEPS.includes(theirs.stage) || task.stage === "completed" || task.stage === "published")) {
    taken = taken.filter((f) => f !== "stage");
    const said = `moved to ${TASK_STAGE_LABELS[theirs.stage]} there. Not applied, as what the client has seen or approved is recorded here`;
    await record(run, tx, project.id, task.id, said);
    if (pmId) await tell(tx, pmId, project, about, said, `${task.id}-stage-${theirs.stage}`);
  }
  const start = taken.includes("startDate") ? theirs.startDate : task.startDate;
  const due = taken.includes("dueDate") ? theirs.dueDate : task.dueDate;
  if (start && due && due < start) taken = taken.filter((f) => f !== "startDate" && f !== "dueDate");

  if (taken.length > 0) {
    const values: Partial<typeof tasks.$inferInsert> = Object.fromEntries(
      taken.filter((f) => f !== "ownerId").map((f) => [f, theirs[f]]),
    );
    if (taken.includes("ownerId")) values.assigneeId = theirs.ownerId!;
    if (taken.includes("description")) {
      const doc = descriptionFromErp(card.description, MAX_TEXT);
      values.descriptionDoc = doc;
      values.description = doc && plainText(doc);
    }
    const to = taken.includes("stage") ? theirs.stage! : null;
    if (to && task.clientType) {
      values.waitingSince = waitingAfter(task, to, dateIn(businessTimeZone(), run.now));
      if (task.stage === "waiting") values.clientNextStep = null;
    }
    await tx.update(tasks).set({ ...values, updatedAt: run.now }).where(eq(tasks.id, task.id));
    if (taken.includes("ownerId")) {
      await tx.delete(taskMembers).where(and(eq(taskMembers.taskId, task.id), eq(taskMembers.staffId, theirs.ownerId!)));
      await joinProject(tx, project.id, [theirs.ownerId!]);
    }
    await record(
      run,
      tx,
      project.id,
      task.id,
      applied(taken, ours, theirs, names),
      taken.map((f) => changeOf("task", task.id, f, ours[f], theirs[f])),
    );
    // Whoever had set it here hears that a later change in the ERP replaced it.
    for (const field of taken) {
      const by = edits(task.id, field)?.by;
      if (by) await tell(tx, by, project, about, `${LABELS[field].toLowerCase()} was changed in the ERP after you set it`, `${task.id}-${field}-${String(theirs[field])}`);
    }
  }
  for (const field of keep) {
    await record(run, tx, project.id, task.id, kept(field, ours[field], theirs[field], names));
  }

  const before = base?.memberIds ?? [];
  const joining = theirs.memberIds.filter((id) => !before.includes(id));
  const leaving = base ? before.filter((id) => !theirs.memberIds.includes(id)) : [];
  if (leaving.length > 0) {
    await tx.delete(taskMembers).where(and(eq(taskMembers.taskId, task.id), inArray(taskMembers.staffId, leaving)));
  }
  if (joining.length > 0) {
    const owner = taken.includes("ownerId") ? theirs.ownerId : task.assigneeId;
    const others = joining.filter((id) => id !== owner);
    if (others.length > 0) {
      await tx.insert(taskMembers).values(others.map((staffId) => ({ taskId: task.id, staffId }))).onConflictDoNothing();
      await joinProject(tx, project.id, others);
    }
  }

  // What stays ours is a change still to be passed to the ERP.
  const sentBefore = row.synced?.ours as Record<string, unknown> | undefined;
  return sentBefore && { ...sentBefore, ...Object.fromEntries(keep.map((f) => [f, theirs[f]])) };
}

async function followChecklist(run: Run, tx: Db, project: Project, task: Task, card: ErpTask, links: LinkRow[]) {
  const rows = await tx.select().from(taskChecklists).where(eq(taskChecklists.taskId, task.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const linked = links.filter((l) => l.kind === "checklist");
  const add = linker(tx, project.id, run.now);
  let position = rows.map((r) => r.position).sort().at(-1) ?? null;
  const said: string[] = [];
  const named = (item: { title: string; done: boolean }) => `"${item.title}" (${item.done ? "done" : "not done"})`;

  for (const item of card.checklist) {
    const found = linked.find((l) => l.erpId === item.id);
    if (!found) {
      position = generateKeyBetween(position, null);
      const by = { id: project.createdById!, name: "" };
      await insertChecklistItem(tx, add, task.id, item, position, by, run.now);
      said.push(`${named({ title: item.name, done: item.is_done })} added`);
      continue;
    }
    const row = byId.get(found.localId);
    if (!row) continue;
    const theirs = { title: item.name, done: item.is_done };
    const ours = { title: row.title, done: row.completedAt !== null };
    const base = found.synced?.checklist;
    const differs = (a: typeof ours, b: typeof ours) => a.title !== b.title || a.done !== b.done;
    const changed = base ? differs(theirs, base) : differs(theirs, ours) && row.updatedAt <= row.createdAt;
    if (!changed) continue;
    const editedHere = base ? differs(ours, base) : false;
    const theirAt = item.updated_at ? new Date(item.updated_at) : run.now;
    if (!(editedHere && row.updatedAt >= theirAt) && differs(theirs, ours)) {
      await tx
        .update(taskChecklists)
        .set({
          title: theirs.title,
          completedAt: theirs.done ? (row.completedAt ?? run.now) : null,
          completedById: theirs.done ? (row.completedById ?? project.createdById) : null,
          updatedAt: run.now,
        })
        .where(eq(taskChecklists.id, row.id));
      said.push(`${named(ours)} is now ${named(theirs)}`);
    } else if (differs(theirs, ours)) {
      said.push(`${named(theirs)} there, kept here as ${named(ours)}`);
    }
    await link(tx, found, { checklist: theirs, ours: theirs, ...(found.synced?.card && { card: found.synced.card }) }, null, run.now);
  }

  // Removed there: it goes here too, unless somebody has changed it since.
  for (const found of linked) {
    const row = byId.get(found.localId);
    if (!row || card.checklist.some((item) => item.id === found.erpId)) continue;
    const base = found.synced?.checklist;
    if (base && base.title === row.title && base.done === (row.completedAt !== null)) {
      await tx.delete(taskChecklists).where(eq(taskChecklists.id, row.id));
      said.push(`"${row.title}" removed`);
    }
    await tx.delete(erpLinks).where(eq(erpLinks.id, found.id));
  }
  if (said.length > 0) await record(run, tx, project.id, task.id, `checklist: ${said.join("; ")}`);
}

async function announce(tx: Db, run: Run, project: Project, task: Task, added: NonNullable<Awaited<ReturnType<typeof insertComment>>>, by: string) {
  for (const person of added.mentioned) {
    if (person.staffId === added.author?.id) continue;
    await tx.insert(commentMentions).values({ commentId: added.id, staffId: person.staffId }).onConflictDoNothing();
    await notify(tx, {
      recipientId: person.staffId,
      actorType: "system",
      kind: "mention",
      title: `${by} mentioned you on ${task.title}`,
      body: project.bookTitle,
      href: `/projects/${project.id}/tasks/${task.id}`,
      entityType: "task",
      entityId: task.id,
      dedupeKey: `mention-${added.id}`,
    });
  }
}

async function followComments(run: Run, tx: Db, project: Project, task: Task, card: ErpTask, links: LinkRow[]) {
  const rows = await tx.select().from(comments).where(eq(comments.taskId, task.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const linked = links.filter((l) => l.kind === "comment");
  const add = linker(tx, project.id, run.now, true);

  for (const comment of card.comments) {
    const found = linked.find((l) => l.erpId === comment.id);
    const by = comment.by ? (run.people.matched.get(comment.by.id)?.name ?? comment.by.name) : "ERP";
    if (!found) {
      // Written by us, with the link not saved yet.
      const mine = comment.external_id ? byId.get(comment.external_id) : undefined;
      if (mine) {
        await add("comment", mine.id, comment.id, comment.version, { mine: true, ours: lineText(mine.body as CommentDoc), card: card.id });
        continue;
      }
      const added = await insertComment(tx, add, task.id, comment, run.people);
      if (!added) continue;
      await announce(tx, run, project, task, added, by);
      await record(run, tx, project.id, task.id, `comment from ${by}`);
      continue;
    }
    const row = byId.get(found.localId);
    // Taken down here, or unchanged there.
    if (!row || row.deletedAt || found.version === comment.version || !comment.body_text.trim()) continue;
    const theirAt = new Date(comment.updated_at ?? comment.created_at);
    let synced = found.synced ?? {};
    if (row.editedAt && row.editedAt >= theirAt && row.editedAt > found.syncedAt) {
      const said = `${by} edited a comment there. Ours is kept, as it was edited here later. Theirs: ${comment.body_text}`;
      await record(run, tx, project.id, task.id, said);
    } else {
      const { body } = commentBody(comment, run.people);
      await tx.update(comments).set({ body, editedAt: run.now }).where(eq(comments.id, row.id));
      if (synced.mine) synced = { ...synced, ours: lineText(body) };
      await record(run, tx, project.id, task.id, `${by} edited a comment. It said: ${plainText(row.body)}`);
    }
    await link(tx, found, synced, comment.version, run.now);
  }

  for (const found of linked) {
    const row = byId.get(found.localId);
    if (!row || found.synced?.gone || card.comments.some((c) => c.id === found.erpId)) continue;
    await tx.update(comments).set({ deletedAt: run.now }).where(eq(comments.id, row.id));
    await tx.delete(commentMentions).where(eq(commentMentions.commentId, row.id));
    await link(tx, found, { ...found.synced, gone: true }, found.version, run.now);
    await record(run, tx, project.id, task.id, "a comment was deleted");
  }
}

async function followFiles(run: Run, tx: Db, project: Project, task: Task, card: ErpTask, links: LinkRow[]) {
  const rows = await tx.select().from(attachments).where(eq(attachments.taskId, task.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const found of links.filter((l) => l.kind === "file")) {
    const row = byId.get(found.localId);
    if (!row || found.synced?.gone || card.files.some((f) => f.id === found.erpId)) continue;
    await link(tx, found, { ...found.synced, gone: true }, null, run.now);
    if (!row.removedAt) await record(run, tx, project.id, task.id, `${row.name} was removed there. Our copy is kept`);
  }
}

/** Reads one project again and applies what changed. */
async function followOne(run: Run, projectLink: LinkRow, events: ErpEvent[]) {
  const { db, erp, now } = run;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectLink.projectId));
  if (!project || project.archivedAt) return null;

  let snapshot: ErpSnapshot;
  try {
    snapshot = await erp.snapshot(projectLink.erpId);
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error;
    if (!projectLink.synced?.gone) {
      await db.transaction(async (tx) => {
        const said = "the project was deleted there. It is kept here";
        await record(run, tx, project.id, null, said);
        const pm = project.pmId ?? project.createdById;
        if (pm) await tell(tx, pm, project, null, said, `${project.id}-gone`);
        await link(tx, projectLink, { ...projectLink.synced, gone: true }, projectLink.version, now);
      });
    }
    return null;
  }
  const cards = snapshot.tasks.filter((card) => !card.deleted_at).toSorted((a, b) => a.id - b.id);

  // Files are fetched first, so that nothing is half written if one cannot be.
  const before = await db.select().from(erpLinks).where(eq(erpLinks.projectId, project.id));
  const known = new Set(before.filter((l) => l.kind === "file").map((l) => l.erpId));
  const skippedBefore = new Set(before.flatMap((l) => (l.kind === "card" ? (l.synced?.skipped ?? []) : [])));
  const stored: StoredFile[] = [];
  const refused: { taskId: number; fileId: number; why: string }[] = [];
  const used = new Set<string>();
  const ourFiles = new Set(
    (
      await db
        .select({ id: attachments.id })
        .from(attachments)
        .innerJoin(tasks, eq(tasks.id, attachments.taskId))
        .where(eq(tasks.projectId, project.id))
    ).map((f) => f.id),
  );
  const sentByUs: { localId: string; erpId: number }[] = [];

  try {
    for (const card of cards) {
      for (const file of card.files) {
        if (known.has(file.id) || skippedBefore.has(file.id)) continue;
        if (file.external_id && ourFiles.has(file.external_id)) {
          sentByUs.push({ localId: file.external_id, erpId: file.id });
          continue;
        }
        let why = fileRefusal(file.name, file.size_bytes);
        if (!why) {
          const bytes = await erp.file(card.id, file.id);
          why = fileRefusal(file.name, bytes.byteLength);
          if (!why) stored.push({ taskId: card.id, file, storageName: await storeFile(bytes), size: bytes.byteLength });
        }
        if (why) refused.push({ taskId: card.id, fileId: file.id, why });
      }
    }

    await db.transaction(async (tx) => {
      // The same lock as importing, so a project is never written by both at once.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('erp-import'))`);
      const links = await tx.select().from(erpLinks).where(eq(erpLinks.projectId, project.id));
      const projectRow = links.find((l) => l.kind === "project")!;
      const { manager, pmId } = await followProject(run, tx, project, projectRow, snapshot, events);

      const ours = await tx.select().from(tasks).where(eq(tasks.projectId, project.id));
      const byId = new Map(ours.map((t) => [t.id, t]));
      let position = ours.flatMap((t) => (t.position ? [t.position] : [])).sort().at(-1) ?? null;
      const add = linker(tx, project.id, now, true);
      const fallback: Staff = { id: project.createdById!, name: "" };

      for (const card of cards) {
        let row = links.find((l) => l.kind === "card" && l.erpId === card.id);
        // Made by us, with the link not saved yet: it is ours, not a new one.
        const mine = !row && card.external_id ? byId.get(card.external_id) : undefined;
        if (mine) {
          await add("card", mine.id, card.id, card.version, { view: cardView(card, run.people.matched) });
          continue;
        }
        let taskId = row?.localId;
        let owed: Record<string, unknown> | undefined;
        const commentIds = new Map<number, string>();

        if (!row) {
          position = generateKeyBetween(position, null);
          const added = await insertCard(tx, { link: add, projectId: project.id, card, people: run.people, manager, by: fallback, position, now });
          taskId = added.taskId;
          for (const [theirs, mine] of added.commentIds) commentIds.set(theirs, mine);
          await joinProject(tx, project.id, added.people);
          await record(run, tx, project.id, added.taskId, "card added");
          await notify(tx, {
            recipientId: added.ownerId,
            actorType: "system",
            kind: "task_assigned",
            title: `${card.name} was added in the ERP for you`,
            body: project.bookTitle,
            href: `/projects/${project.id}/tasks/${added.taskId}`,
            entityType: "task",
            entityId: added.taskId,
            dedupeKey: `erp-new-${added.taskId}`,
          });
          [row] = await tx.select().from(erpLinks).where(and(eq(erpLinks.kind, "card"), eq(erpLinks.erpId, card.id)));
        } else {
          const task = byId.get(row.localId);
          // Archived here means finished with here. Its version is still noted, so
          // that moving it to Cancelled there is not refused.
          if (task?.archivedAt && (row.version !== card.version || row.synced?.stale)) {
            await link(tx, row, { ...row.synced, stale: undefined, view: cardView(card, run.people.matched) }, card.version, now);
          }
          if (!task || task.archivedAt) continue;
          if (row.synced?.gone) await record(run, tx, project.id, task.id, "the card was restored there");
          owed = await followCard(run, tx, project, pmId, row, card, task, events);
          await followChecklist(run, tx, project, task, card, links.filter((l) => l.kind === "checklist"));
          await followComments(run, tx, project, task, card, links);
          await followFiles(run, tx, project, task, card, links);
        }

        for (const found of links) {
          if (found.kind === "comment") commentIds.set(found.erpId, found.localId);
        }
        for (const l of await tx.select().from(erpLinks).where(and(eq(erpLinks.kind, "comment"), eq(erpLinks.projectId, project.id)))) {
          commentIds.set(l.erpId, l.localId);
        }
        for (const file of stored.filter((s) => s.taskId === card.id)) {
          if (links.some((l) => l.kind === "file" && l.erpId === file.file.id)) continue;
          const commentId = (file.file.comment_id && commentIds.get(file.file.comment_id)) || null;
          await insertFile(tx, add, file, taskId!, commentId, run.people.matched);
          used.add(file.storageName);
          await record(run, tx, project.id, taskId!, `${file.file.name} added`);
        }

        const left = refused.filter((r) => r.taskId === card.id);
        for (const r of left) await record(run, tx, project.id, taskId!, `a file was left out. ${r.why}`);
        const view = cardView(card, run.people.matched);
        const skipped = [...new Set([...(row.synced?.skipped ?? []), ...left.map((r) => r.fileId)])];
        const was = row.synced;
        if (left.length > 0 || was?.gone || was?.stale || row.version !== card.version || !isDeepStrictEqual(was?.view, view)) {
          const ours = (owed ?? was?.ours) as ErpSynced["ours"];
          const refused = was?.refused;
          await link(tx, row, { view, ...(ours && { ours }), ...(refused && { refused }), ...(skipped.length > 0 ? { skipped } : {}) }, card.version, now);
        }
      }

      for (const file of sentByUs) await add("file", file.localId, file.erpId, null, { mine: true });

      for (const row of links.filter((l) => l.kind === "card" && !l.synced?.gone)) {
        const task = byId.get(row.localId);
        if (!task || cards.some((card) => card.id === row.erpId)) continue;
        const said = "the card was deleted there. It is kept here";
        await record(run, tx, project.id, task.id, said);
        if (pmId) await tell(tx, pmId, project, task, said, `${task.id}-gone`);
        await link(tx, row, { ...row.synced, gone: true }, row.version, now);
      }
    });
  } finally {
    // Whatever was fetched and not put on a card is not kept.
    await Promise.all(stored.filter((s) => !used.has(s.storageName)).map((s) => removeStoredFile(s.storageName)));
  }
  return snapshot.as_of_event_id;
}

/** Turned on, projects created in the ERP from now on arrive by themselves. */
export async function setNewProjects(db: Db, actor: StaffDto, erp: ErpSource, on: boolean): Promise<ErpArrivals> {
  if (!on) {
    await db.update(erpState).set({ newAfter: null, newById: null });
    return null;
  }
  // Where the log stands is read first, so nothing made meanwhile is stepped over.
  const log = await erp.changes();
  const newAfter = Math.max(0, ...(await erp.projects()).map((p) => p.id));
  const [state] = await db
    .insert(erpState)
    .values({ id: "erp", newAfter, newById: actor.id, cursor: log === "expired" ? null : log.next })
    .onConflictDoUpdate({
      target: erpState.id,
      set: { newAfter, newById: actor.id, cursor: sql`coalesce(${erpState.cursor}, excluded.cursor)` },
    })
    .returning();
  return { after: state.newAfter!, by: actor.name };
}

/** Turned on, what changes here from now on is sent to the ERP. */
export async function setSending(db: Db, on: boolean, now = new Date()) {
  const [before] = await db.select().from(erpState);
  // Switching on what is already on must not forget what is still to be sent.
  if (on && !before?.sendSince) await noteFromHere(db, now);
  const sendSince = on ? (before?.sendSince ?? now) : null;
  await db
    .insert(erpState)
    .values({ id: "erp", sendSince })
    .onConflictDoUpdate({ target: erpState.id, set: { sendSince } });
  return sendSince ? { since: sendSince.toISOString() } : null;
}

/**
 * Brings in one new project. It waits where the ERP names no client, and is
 * looked at again when it changes there, or at the next full check.
 */
async function arrive(run: Run, by: StaffDto, erpId: number) {
  const contact = await run.erp.contact(erpId);
  if (!contact?.name?.trim()) return;
  try {
    const { projectId } = await importProject(run.db, by, run.erp, erpId, {}, run.now, { arrived: true });
    run.changes++;
    const [project] = await run.db.select().from(projects).where(eq(projects.id, projectId));
    await tell(run.db, project.pmId ?? by.id, project, null, "arrived from the ERP and waits for the sales handoff", `${projectId}-arrived`);
  } catch (error) {
    // Brought in meanwhile, by a person or another round.
    if ((error as { status?: number }).status !== 409) throw error;
  }
}

/** Whoever switched arrivals on, as long as they still work here. */
async function arrivalsBy(db: Db, staffId: string | null): Promise<StaffDto> {
  const [found] = staffId
    ? await db
        .select({ id: staffUsers.id, name: staffUsers.name, email: staffUsers.email, role: staffUsers.role, isActive: staffUsers.isActive })
        .from(staffUsers)
        .where(and(eq(staffUsers.id, staffId), eq(staffUsers.isActive, true)))
    : [];
  if (!found) throw new Error("Whoever switched new ERP projects on has left. Switch it off and on again");
  return found;
}

/** Everything the log holds after a position, or null if it no longer goes back that far. */
async function readLog(erp: ErpSource, after: number) {
  const events: ErpEvent[] = [];
  let next = after;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = await erp.changes(next);
    if (read === "expired") return null;
    events.push(...read.events);
    next = read.next;
    if (!read.more) break;
  }
  return { events, next };
}

/** A round that died is taken to have ended after this long. */
const ROUND_MS = 10 * 60 * 1000;

/**
 * One round: what changed since the last one, and once a day every imported
 * project, in case the log missed something. Safe to run again at any time. Only
 * one runs at once, or one could read what another is halfway through writing.
 */
export async function syncErp(db: Db, erp: ErpSource & Partial<ErpWriter>, options: { now?: Date; full?: boolean } = {}): Promise<ErpSyncResult> {
  const started = new Date();
  const [mine] = await db
    .insert(erpState)
    .values({ id: "erp", busySince: started })
    .onConflictDoUpdate({
      target: erpState.id,
      set: { busySince: started },
      setWhere: or(isNull(erpState.busySince), lt(erpState.busySince, new Date(started.getTime() - ROUND_MS))),
    })
    .returning({ id: erpState.id });
  if (!mine) return { projects: 0, changes: 0, errors: [], sent: 0, busy: true };
  try {
    return await oneRound(db, erp, options);
  } finally {
    await db.update(erpState).set({ busySince: null });
  }
}

async function oneRound(
  db: Db,
  erp: ErpSource & Partial<ErpWriter>,
  { now = new Date(), full = false }: { now?: Date; full?: boolean },
): Promise<ErpSyncResult> {
  const links = await db.select().from(erpLinks).where(eq(erpLinks.kind, "project"));
  const [state] = await db.select().from(erpState);
  const newAfter = state?.newAfter ?? null;
  if (links.length === 0 && newAfter === null) return { projects: 0, changes: 0, errors: [], sent: 0 };
  let cursor = state?.cursor ?? null;
  const log = cursor === null ? null : await readLog(erp, cursor);
  // With no log to read from, note where it stands before looking at anything.
  const start = log ? null : await erp.changes();
  const everything =
    full || !log || !state?.fullCheckAt || now.getTime() - state.fullCheckAt.getTime() > FULL_CHECK_MS;
  // Our own writes need no reading back.
  const events = (log?.events ?? []).filter((event) => !event.is_own);
  const touched = new Set(events.map((event) => event.resource.project_id));
  // Also those where an edit of ours was refused, whether or not the log says why.
  const refused = new Set(
    (await db.select({ projectId: erpLinks.projectId }).from(erpLinks).where(sql`${erpLinks.synced} ->> 'stale' = 'true'`)).map(
      (l) => l.projectId,
    ),
  );
  const wanted = links.filter((l) => everything || touched.has(l.erpId) || refused.has(l.projectId));
  // Projects made since arrivals were switched on, and not here yet.
  const linked = new Set(links.map((l) => l.erpId));
  const fresh =
    newAfter === null
      ? []
      : (everything ? (await erp.projects()).filter((p) => !p.deleted_at).map((p) => p.id) : [...touched])
          .filter((id): id is number => typeof id === "number" && id > newAfter && !linked.has(id))
          .toSorted((a, b) => a - b);

  const errors: string[] = [];
  const asOf: number[] = [];
  let changes = 0;
  if (wanted.length > 0 || fresh.length > 0) {
    const run: Run = { db, erp, people: await matchStaff(db, erp), now, changes: 0 };
    for (const projectLink of wanted) {
      try {
        const read = await followOne(
          run,
          projectLink,
          events.filter((event) => event.resource.project_id === projectLink.erpId),
        );
        if (read !== null) asOf.push(read);
        // Only when something happened there: the ERP allows so many of these a day.
        if (read !== null && touched.has(projectLink.erpId)) await noteSales(db, erp, projectLink.projectId, projectLink.erpId, now);
      } catch (error) {
        console.error(error);
        errors.push(`ERP project #${projectLink.erpId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const erpId of fresh) {
      try {
        await arrive(run, await arrivalsBy(db, state!.newById), erpId);
      } catch (error) {
        console.error(error);
        errors.push(`ERP project #${erpId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    changes = run.changes;
  }

  // Left where it was after a failure, so the same changes are looked at again.
  if (errors.length === 0) {
    cursor = log?.next ?? (asOf.length > 0 ? Math.min(...asOf) : start && start !== "expired" ? start.next : cursor);
  }
  const fullCheckAt = everything && errors.length === 0 ? now : (state?.fullCheckAt ?? null);

  // Sending comes after reading, so that a change there is settled first. Its
  // failures do not move the log back: what was not sent differs still.
  let sent = 0;
  if (state?.sendSince && erp.write && erp.stages) {
    const sending = {
      db,
      erp: erp as ErpSource & ErpWriter,
      people: await matchStaff(db, erp),
      since: state.sendSince,
      now,
      sent: 0,
      errors: [] as string[],
    };
    await sendErp(sending);
    sent = sending.sent;
    errors.push(...sending.errors);
  }

  const values = { cursor, checkedAt: now, fullCheckAt, error: errors.join("; ").slice(0, 500) || null };
  await db.insert(erpState).values({ id: "erp", ...values }).onConflictDoUpdate({ target: erpState.id, set: values });
  return { projects: wanted.length + fresh.length, changes, errors, sent };
}
