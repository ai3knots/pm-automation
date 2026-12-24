// Bringing one ERP project over, by hand, once. Nothing is sent back to the ERP,
// nobody is notified, and the AI is told to leave the project alone until a
// person hands it over.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import {
  aiHandsOff,
  attachments,
  clients,
  comments,
  erpLinks,
  projectMembers,
  projects,
  staffUsers,
  taskChecklists,
  taskMembers,
  tasks,
} from "../../db/schema";
import { cleanFileName, extensionOf, FILE_TYPES, fileRefusal } from "../../lib/attachments";
import { plainText, textComment } from "../../lib/comment-doc";
import type { StaffDto } from "../../lib/domain";
import {
  commentFromText,
  type ErpImportResult,
  type ErpOverview,
  type ErpPreview,
  priorityFromErp,
  stageFromErp,
  stateFromErp,
  textFromErp,
} from "../../lib/erp";
import { generateKeyBetween } from "../../lib/fractional-index";
import { checkRole } from "../assignees";
import { removeStoredFile, storeFile } from "../attachment-store";
import { AppError } from "../errors";
import { recordChange } from "../timeline";
import { parse } from "../validation";
import type { ErpFile, ErpSource } from "./client";

type Staff = { id: string; name: string };

const MAX_TITLE = 200;
const MAX_TEXT = 4000;

/** Who in the ERP also works here, matched by email address. */
async function matchStaff(db: Db, erp: ErpSource) {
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
  return { theirs, matched };
}

const linkedProject = async (db: Db, erpId: number) => {
  const [link] = await db
    .select({ projectId: erpLinks.projectId })
    .from(erpLinks)
    .where(and(eq(erpLinks.kind, "project"), eq(erpLinks.erpId, erpId)));
  return link?.projectId ?? null;
};

export async function erpOverview(db: Db, erp: ErpSource | null): Promise<ErpOverview> {
  if (!erp) return { configured: false };
  const [me, list, staff, links] = await Promise.all([
    erp.me(),
    erp.projects(),
    matchStaff(db, erp),
    db.select().from(erpLinks).where(eq(erpLinks.kind, "project")),
  ]);
  const imported = new Map(links.map((link) => [link.erpId, link.projectId]));
  return {
    configured: true,
    company: me.company,
    environment: me.environment,
    projects: list
      .filter((project) => !project.deleted_at)
      .toSorted((a, b) => b.id - a.id)
      .map((project) => ({
        erpId: project.id,
        name: project.name,
        status: project.status,
        manager: project.project_manager?.name ?? null,
        url: project.url,
        projectId: imported.get(project.id) ?? null,
      })),
    people: staff.theirs
      .filter((user) => user.is_active)
      .map((user) => ({
        erpId: user.id,
        name: user.name,
        email: user.email,
        erpRole: user.role,
        staffName: staff.matched.get(user.id)?.name ?? null,
      }))
      .toSorted((a, b) => Number(!a.staffName) - Number(!b.staffName) || a.name.localeCompare(b.name)),
  };
}

/** Everything read from the ERP, and what it will become here. */
async function gather(db: Db, erp: ErpSource, erpId: number) {
  const [{ project, tasks: allTasks }, contact, { theirs, matched }] = await Promise.all([
    erp.snapshot(erpId),
    erp.contact(erpId),
    matchStaff(db, erp),
  ]);
  const cards = allTasks.filter((task) => !task.deleted_at).toSorted((a, b) => a.id - b.id);
  const notes: string[] = [];

  const name = contact?.name?.trim() || null;
  const email = contact?.email?.trim() || null;
  const [existing] = email
    ? await db
        .select()
        .from(clients)
        .where(sql`lower(${clients.email}) = ${email.toLowerCase()}`)
    : [];

  let manager: Staff | null = null;
  const theirManager = project.project_manager;
  if (theirManager) {
    const ours = matched.get(theirManager.id);
    if (!ours) {
      notes.push(`${theirManager.name} is the project manager in the ERP and has no account here, so no PM is set.`);
    } else {
      try {
        await checkRole(db, ours.id, "pm");
        manager = ours;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        notes.push(`${ours.name} is the project manager in the ERP, but their role here cannot be one, so no PM is set.`);
      }
    }
  }

  const files: { taskId: number; file: ErpFile }[] = [];
  for (const card of cards) {
    for (const file of card.files) {
      const refusal = fileRefusal(file.name, file.size_bytes);
      if (refusal) notes.push(`Left out of "${card.name}": ${refusal}.`);
      else files.push({ taskId: card.id, file });
    }
  }
  if (project.milestones.length > 0) {
    notes.push(`${project.milestones.length} milestones stay in the ERP: we have none here.`);
  }
  const unmatchedOwners = [
    ...new Set(cards.flatMap((card) => (card.owner && !matched.has(card.owner.id) ? [card.owner.name] : []))),
  ];
  if (unmatchedOwners.length > 0) {
    notes.push(`No account here for ${unmatchedOwners.join(", ")}, so their cards go to ${manager?.name ?? "you"}.`);
  }

  const names = new Map(theirs.map((user) => [user.id, user.name]));
  return { project, contact: { name, email, phone: contact?.phone?.trim() || null }, existing, manager, matched, names, cards, files, notes };
}

export async function previewImport(db: Db, actor: StaffDto, erp: ErpSource, erpId: number): Promise<ErpPreview> {
  const found = await gather(db, erp, erpId);
  const { project, contact, existing, manager, matched, cards } = found;
  const client: ErpPreview["client"] = existing
    ? { kind: "existing", name: existing.name, email: existing.email, willClose: existing.status !== "closed" }
    : contact.name
      ? { kind: "new", name: contact.name, email: contact.email, phone: contact.phone }
      : {
          kind: "missing",
          choices: await db
            .select({ id: clients.id, name: clients.name })
            .from(clients)
            .where(eq(clients.status, "closed"))
            .orderBy(clients.name),
        };
  return {
    erpId,
    name: project.name,
    state: stateFromErp(project.status),
    startDate: project.start_date,
    endDate: project.end_date,
    url: project.url,
    projectId: await linkedProject(db, erpId),
    client,
    manager: manager?.name ?? null,
    cards: cards.map((card) => ({
      erpId: card.id,
      title: card.name,
      stage: stageFromErp(card.stage?.name),
      owner: ownerOf(card, matched, manager, actor).name,
    })),
    comments: cards.reduce((sum, card) => sum + card.comments.filter((c) => c.body_text.trim()).length, 0),
    files: found.files.length,
    notes: found.notes,
  };
}

/** Its own owner, else whoever else is on it, else the PM, else whoever is importing. */
function ownerOf(
  card: { owner: { id: number } | null; assignees: { id: number }[] },
  matched: Map<number, Staff>,
  manager: Staff | null,
  actor: StaffDto,
): Staff {
  const theirs = [card.owner, ...card.assignees].flatMap((person) => (person ? [matched.get(person.id)] : []));
  return theirs.find((person) => person !== undefined) ?? manager ?? { id: actor.id, name: actor.name };
}

const choice = z.strictObject({
  clientId: z.uuid().optional(),
  clientName: z.string().trim().min(1).max(200).optional(),
});

export async function importProject(
  db: Db,
  actor: StaffDto,
  erp: ErpSource,
  erpId: number,
  input: unknown = {},
  now = new Date(),
): Promise<ErpImportResult> {
  const chosen = parse(choice, input);
  const already = "That ERP project has already been imported";
  if (await linkedProject(db, erpId)) throw new AppError(409, already);
  const found = await gather(db, erp, erpId);
  const { project, contact, existing, manager, matched, cards, notes } = found;
  if (!existing && !contact.name && !chosen.clientId && !chosen.clientName) {
    throw new AppError(400, "The ERP has no client for this project. Choose one first.");
  }

  // Files are fetched first, so nothing is written here unless they could be.
  const stored: { taskId: number; file: ErpFile; storageName: string; size: number }[] = [];
  try {
    for (const { taskId, file } of found.files) {
      const bytes = await erp.file(taskId, file.id);
      const refusal = fileRefusal(file.name, bytes.byteLength);
      if (refusal) notes.push(`Left out: ${refusal}.`);
      else stored.push({ taskId, file, storageName: await storeFile(bytes), size: bytes.byteLength });
    }

    return await db.transaction(async (tx) => {
      // Two people pressing Import at once: the second waits here, then is told.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('erp-import'))`);
      if (await linkedProject(tx, erpId)) throw new AppError(409, already);

      const clientId = await settleClient(tx, actor, { existing, contact, chosen }, now);
      const start = project.start_date;
      const end = project.end_date && (!start || project.end_date >= start) ? project.end_date : null;
      const [created] = await tx
        .insert(projects)
        .values({
          clientId,
          bookTitle: project.name.slice(0, MAX_TITLE),
          description: textFromErp(project.description)?.slice(0, MAX_TEXT) ?? null,
          state: stateFromErp(project.status),
          pmId: manager?.id ?? null,
          startDate: start,
          endDate: end,
          tags: project.tags.slice(0, 20),
          estimatedHours: project.estimated_hours ?? null,
          createdById: actor.id,
        })
        .returning({ id: projects.id });
      await tx.insert(aiHandsOff).values({ projectId: created.id, setById: actor.id });

      const link = (kind: "project" | "card" | "checklist" | "comment" | "file", localId: string, id: number, version: string | null = null) =>
        tx.insert(erpLinks).values({ kind, localId, erpId: id, projectId: created.id, version, syncedAt: now });
      await link("project", created.id, erpId, project.version);
      await recordChange(
        tx,
        actor,
        created.id,
        `Imported from ERP project #${erpId}, with AI hands off until someone hands it over`,
      );

      const team = new Set(project.members.flatMap((m) => matched.get(m.id)?.id ?? []));
      const cardIds = new Map<number, string>();
      const commentIds = new Map<number, string>();
      let position: string | null = null;
      let commentCount = 0;

      for (const card of cards) {
        const owner = ownerOf(card, matched, manager, actor);
        const others = [...new Set(card.assignees.flatMap((p) => matched.get(p.id)?.id ?? []))].filter((id) => id !== owner.id);
        for (const id of [owner.id, ...others]) team.add(id);
        const description = textFromErp(card.description)?.slice(0, MAX_TEXT) ?? null;
        const due = card.end_date && (!card.start_date || card.end_date >= card.start_date) ? card.end_date : null;
        position = generateKeyBetween(position, null);
        const [task] = await tx
          .insert(tasks)
          .values({
            projectId: created.id,
            title: card.name.slice(0, MAX_TITLE),
            description,
            descriptionDoc: description ? textComment([{ type: "text", text: description }]) : null,
            position,
            assigneeId: owner.id,
            startDate: card.start_date,
            dueDate: due,
            stage: stageFromErp(card.stage?.name),
            priority: priorityFromErp(card.priority),
            // A card here needs hours. The ERP's zero means nobody said.
            estimatedHours: card.estimated_hours && card.estimated_hours > 0 ? Math.min(card.estimated_hours, 9999) : 1,
            createdById: actor.id,
            createdAt: new Date(card.created_at),
          })
          .returning({ id: tasks.id });
        cardIds.set(card.id, task.id);
        await link("card", task.id, card.id, card.version);
        if (others.length > 0) await tx.insert(taskMembers).values(others.map((staffId) => ({ taskId: task.id, staffId })));
        await recordChange(tx, actor, created.id, `Imported from ERP card #${card.id}`, undefined, task.id);

        let itemPosition: string | null = null;
        for (const item of card.checklist) {
          itemPosition = generateKeyBetween(itemPosition, null);
          const [row] = await tx
            .insert(taskChecklists)
            .values({
              taskId: task.id,
              title: item.name,
              position: itemPosition,
              completedAt: item.is_done ? now : null,
              completedById: item.is_done ? actor.id : null,
              createdById: actor.id,
            })
            .returning({ id: taskChecklists.id });
          await link("checklist", row.id, item.id);
        }

        for (const comment of card.comments) {
          // A file attached in the portal arrives as a comment with no words: the file is enough.
          if (!comment.body_text.trim()) continue;
          const author = comment.by ? matched.get(comment.by.id) : undefined;
          const mentioned = comment.mention_user_ids.flatMap((id) => {
            const person = matched.get(id);
            const erpName = found.names.get(id);
            return person && erpName ? [{ erpName, staffId: person.id, name: person.name }] : [];
          });
          const body = commentFromText(comment.body_text, mentioned);
          if (!plainText(body)) continue;
          const [row] = await tx
            .insert(comments)
            .values({
              taskId: task.id,
              authorType: author ? "staff" : "erp",
              authorId: author?.id ?? null,
              externalAuthor: author ? null : (comment.by?.name ?? "ERP"),
              body,
              createdAt: new Date(comment.created_at),
            })
            .returning({ id: comments.id });
          commentIds.set(comment.id, row.id);
          commentCount++;
          await link("comment", row.id, comment.id, comment.version);
        }
      }

      for (const { taskId, file, storageName, size } of stored) {
        const uploader = file.uploaded_by ? matched.get(file.uploaded_by.id) : undefined;
        const name = cleanFileName(file.name);
        const [row] = await tx
          .insert(attachments)
          .values({
            taskId: cardIds.get(taskId)!,
            commentId: (file.comment_id && commentIds.get(file.comment_id)) || null,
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

      if (manager) team.delete(manager.id);
      if (team.size > 0) {
        await tx
          .insert(projectMembers)
          .values([...team].map((staffId) => ({ projectId: created.id, staffId, addedById: actor.id })))
          .onConflictDoNothing();
      }

      return { projectId: created.id, cards: cards.length, comments: commentCount, files: stored.length, notes };
    });
  } catch (error) {
    await Promise.all(stored.map((file) => removeStoredFile(file.storageName)));
    throw error;
  }
}

/** The client this project belongs to here. A project in the ERP means the sale is closed. */
async function settleClient(
  tx: Db,
  actor: StaffDto,
  {
    existing,
    contact,
    chosen,
  }: {
    existing: typeof clients.$inferSelect | undefined;
    contact: { name: string | null; email: string | null; phone: string | null };
    chosen: z.infer<typeof choice>;
  },
  now: Date,
) {
  let found = existing;
  if (!found && !contact.name && chosen.clientId) {
    [found] = await tx.select().from(clients).where(eq(clients.id, chosen.clientId));
    if (!found) throw new AppError(400, "That client was not found");
  }
  if (found) {
    if (found.status !== "closed") {
      await tx.update(clients).set({ status: "closed", closedAt: now, closedById: actor.id }).where(eq(clients.id, found.id));
    }
    return found.id;
  }
  const [created] = await tx
    .insert(clients)
    .values({
      name: contact.name ?? chosen.clientName!,
      email: contact.email,
      phone: contact.phone,
      status: "closed",
      closedAt: now,
      closedById: actor.id,
    })
    .returning({ id: clients.id });
  return created.id;
}
