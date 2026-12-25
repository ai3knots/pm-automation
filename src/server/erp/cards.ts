// What importing and following have in common: matching people, reading an ERP
// card in our terms, and writing its parts here.
import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { attachments, comments, erpLinks, staffUsers, taskChecklists, taskMembers, tasks } from "../../db/schema";
import { cleanFileName, extensionOf, FILE_TYPES } from "../../lib/attachments";
import { plainText } from "../../lib/comment-doc";
import {
  type CardView,
  commentFromText,
  type ErpLinkKind,
  type ErpSynced,
  priorityFromErp,
  type ProjectView,
  stageFromErp,
  stateFromErp,
} from "../../lib/erp";
import { descriptionForErp, descriptionFromErp } from "../../lib/erp-text";
import { generateKeyBetween } from "../../lib/fractional-index";
import { checkRole } from "../assignees";
import { AppError } from "../errors";
import type { ErpComment, ErpFile, ErpSnapshot, ErpSource, ErpTask, ErpUser } from "./client";

export type Staff = { id: string; name: string };
export type People = { matched: Map<number, Staff>; names: Map<number, string> };

export const MAX_TITLE = 200;
export const MAX_TEXT = 4000;

/** Who in the ERP also works here, matched by email address. */
export async function matchStaff(db: Db, erp: ErpSource) {
  const [theirs, ours] = await Promise.all([
    erp.users(),
    db
      .select({ id: staffUsers.id, name: staffUsers.name, email: staffUsers.email })
      .from(staffUsers)
      .where(eq(staffUsers.isActive, true)),
  ]);
  const byEmail = new Map(ours.map((person) => [person.email.toLowerCase(), { id: person.id, name: person.name }]));
  const matched = new Map<number, Staff>();
  for (const user of theirs) {
    const person = byEmail.get(user.email.toLowerCase());
    if (person) matched.set(user.id, person);
  }
  return { theirs, matched, names: new Map(theirs.map((user) => [user.id, user.name])) };
}

/** The ERP user the AI writes as, if it is set up here and active there. */
export const aiUser = (erp: ErpSource, theirs: ErpUser[]) =>
  erp.aiEmail ? theirs.find((user) => user.is_active && user.email.toLowerCase() === erp.aiEmail) : undefined;

/** The ERP's manager as our PM, or why they cannot be. */
export async function managerOf(db: Db, theirs: ErpSnapshot["project"]["project_manager"], matched: People["matched"]) {
  if (!theirs) return { manager: null, why: null };
  const ours = matched.get(theirs.id);
  if (!ours) {
    return { manager: null, why: `${theirs.name} is the project manager in the ERP and has no account here, so no PM is set.` };
  }
  try {
    await checkRole(db, ours.id, "pm");
    return { manager: ours, why: null };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { manager: null, why: `${ours.name} is the project manager in the ERP, but their role here cannot be one, so no PM is set.` };
  }
}

/** Its own owner, else whoever else is on it, else the PM, else the fallback. */
export function ownerOf(card: ErpTask, matched: People["matched"], manager: Staff | null, fallback: Staff): Staff {
  const theirs = [card.owner, ...card.assignees].flatMap((person) => (person ? [matched.get(person.id)] : []));
  return theirs.find((person) => person !== undefined) ?? manager ?? fallback;
}

/** One kept before descriptions had a fixed form, put into it. */
export const inForm = <T extends { description: string | null }>(kept: T): T => ({
  ...kept,
  description: descriptionForErp(descriptionFromErp(kept.description, MAX_TEXT)),
});

export function cardView(card: ErpTask, matched: People["matched"]): CardView {
  const owner = card.owner ? (matched.get(card.owner.id)?.id ?? null) : null;
  const due = card.end_date && (!card.start_date || card.end_date >= card.start_date) ? card.end_date : null;
  return {
    title: card.name.slice(0, MAX_TITLE),
    description: descriptionForErp(descriptionFromErp(card.description, MAX_TEXT)),
    stage: card.stage ? stageFromErp(card.stage.name) : null,
    priority: card.priority ? priorityFromErp(card.priority) : null,
    startDate: card.start_date,
    dueDate: due,
    // The ERP's zero means nobody said.
    estimatedHours: card.estimated_hours && card.estimated_hours > 0 ? Math.min(card.estimated_hours, 9999) : null,
    ownerId: owner,
    memberIds: [...new Set(card.assignees.flatMap((p) => matched.get(p.id)?.id ?? []))].filter((id) => id !== owner).sort(),
  };
}

export function projectView(project: ErpSnapshot["project"], matched: People["matched"], manager: Staff | null): ProjectView {
  const start = project.start_date;
  return {
    state: stateFromErp(project.status),
    startDate: start,
    endDate: project.end_date && (!start || project.end_date >= start) ? project.end_date : null,
    pmId: manager?.id ?? null,
    memberIds: [...new Set(project.members.flatMap((m) => matched.get(m.id)?.id ?? []))].sort(),
  };
}

/** `following`: a comment is news, and is marked with when it came. An import only brings history. */
export function linker(tx: Db, projectId: string, now: Date, following = false) {
  return (kind: ErpLinkKind, localId: string, erpId: number, version: string | null = null, synced: ErpSynced | null = null) => {
    // The clock, not the round's start: the AI may have looked in between.
    const news = following && kind === "comment" && !synced ? { arrived: new Date().toISOString() } : synced;
    return tx.insert(erpLinks).values({ kind, localId, erpId, projectId, version, synced: news, syncedAt: now });
  };
}
export type Link = ReturnType<typeof linker>;

export async function insertChecklistItem(
  tx: Db,
  link: Link,
  taskId: string,
  item: ErpTask["checklist"][number],
  position: string,
  by: Staff,
  now: Date,
) {
  const [row] = await tx
    .insert(taskChecklists)
    .values({
      taskId,
      title: item.name,
      position,
      completedAt: item.is_done ? now : null,
      completedById: item.is_done ? by.id : null,
      createdById: by.id,
      // Equal, so that a later edit here can be told apart.
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: taskChecklists.id });
  const agreed = { title: item.name, done: item.is_done };
  await link("checklist", row.id, item.id, null, { checklist: agreed, ours: agreed });
}

/** A comment's words as ours, and whom it calls who also works here. */
export function commentBody(comment: ErpComment, people: People) {
  const mentioned = comment.mention_user_ids.flatMap((id) => {
    const person = people.matched.get(id);
    const erpName = people.names.get(id);
    return person && erpName ? [{ erpName, staffId: person.id, name: person.name }] : [];
  });
  return { body: commentFromText(comment.body_text, mentioned), mentioned };
}

/** Null for one with no words: a file attached in the portal arrives that way, and the file is enough. */
export async function insertComment(tx: Db, link: Link, taskId: string, comment: ErpComment, people: People) {
  if (!comment.body_text.trim()) return null;
  const { body, mentioned } = commentBody(comment, people);
  if (!plainText(body)) return null;
  const author = comment.by ? people.matched.get(comment.by.id) : undefined;
  const [row] = await tx
    .insert(comments)
    .values({
      taskId,
      authorType: author ? "staff" : "erp",
      authorId: author?.id ?? null,
      externalAuthor: author ? null : (comment.by?.name ?? "ERP"),
      body,
      createdAt: new Date(comment.created_at),
    })
    .returning({ id: comments.id });
  await link("comment", row.id, comment.id, comment.version);
  return { id: row.id, author: author ?? null, mentioned };
}

/** A new card with its checklist and comments. Its files are added once every comment is in. */
export async function insertCard(
  tx: Db,
  {
    link,
    projectId,
    card,
    people,
    manager,
    by,
    position,
    now,
  }: { link: Link; projectId: string; card: ErpTask; people: People; manager: Staff | null; by: Staff; position: string; now: Date },
) {
  const view = cardView(card, people.matched);
  const description = descriptionFromErp(card.description, MAX_TEXT);
  const owner = ownerOf(card, people.matched, manager, by);
  const members = [...new Set(card.assignees.flatMap((p) => people.matched.get(p.id)?.id ?? []))].filter((id) => id !== owner.id);
  const [task] = await tx
    .insert(tasks)
    .values({
      projectId,
      title: view.title,
      description: description && plainText(description),
      descriptionDoc: description,
      position,
      assigneeId: owner.id,
      startDate: view.startDate,
      dueDate: view.dueDate,
      stage: view.stage ?? "todo",
      priority: view.priority ?? "medium",
      // A card here needs hours.
      estimatedHours: view.estimatedHours ?? 1,
      createdById: by.id,
      createdAt: new Date(card.created_at),
    })
    .returning({ id: tasks.id });
  await link("card", task.id, card.id, card.version, { view });
  if (members.length > 0) await tx.insert(taskMembers).values(members.map((staffId) => ({ taskId: task.id, staffId })));

  let itemPosition: string | null = null;
  for (const item of card.checklist) {
    itemPosition = generateKeyBetween(itemPosition, null);
    await insertChecklistItem(tx, link, task.id, item, itemPosition, by, now);
  }

  const commentIds = new Map<number, string>();
  const said: { comment: ErpComment; id: string; author: Staff | null }[] = [];
  for (const comment of card.comments) {
    const added = await insertComment(tx, link, task.id, comment, people);
    if (!added) continue;
    commentIds.set(comment.id, added.id);
    said.push({ comment, id: added.id, author: added.author });
  }
  return { taskId: task.id, ownerId: owner.id, people: [owner.id, ...members], commentIds, comments: said.length };
}

export type StoredFile = { taskId: number; file: ErpFile; storageName: string; size: number };

export async function insertFile(
  tx: Db,
  link: Link,
  { file, storageName, size }: StoredFile,
  taskId: string,
  commentId: string | null,
  matched: People["matched"],
) {
  const uploader = file.uploaded_by ? matched.get(file.uploaded_by.id) : undefined;
  const name = cleanFileName(file.name);
  const [row] = await tx
    .insert(attachments)
    .values({
      taskId,
      commentId,
      uploadedById: uploader?.id ?? null,
      externalUploader: uploader ? null : (file.uploaded_by?.name ?? "ERP"),
      name,
      contentType: FILE_TYPES[extensionOf(name)],
      sizeBytes: size,
      storageName,
      createdAt: new Date(file.created_at),
    })
    .returning({ id: attachments.id });
  await link("file", row.id, file.id);
}
