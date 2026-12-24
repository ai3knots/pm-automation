// Bringing one ERP project over, by hand, once. Nothing is sent back to the ERP,
// nobody is notified, and the AI is told to leave the project alone until a
// person hands it over.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { aiHandsOff, clients, erpLinks, erpState, projectMembers, projects, staffUsers, timelineEntries } from "../../db/schema";
import { fileRefusal } from "../../lib/attachments";
import type { StaffDto } from "../../lib/domain";
import {
  type ErpImportResult,
  type ErpOverview,
  type ErpPreview,
  stageFromErp,
  stateFromErp,
  textFromErp,
} from "../../lib/erp";
import { generateKeyBetween } from "../../lib/fractional-index";
import { removeStoredFile, storeFile } from "../attachment-store";
import { AppError } from "../errors";
import { recordChange } from "../timeline";
import { parse } from "../validation";
import {
  aiUser,
  insertCard,
  insertFile,
  linker,
  managerOf,
  matchStaff,
  MAX_TEXT,
  MAX_TITLE,
  ownerOf,
  projectView,
  type StoredFile,
} from "./cards";
import type { ErpFile, ErpSource } from "./client";
import { noteSales } from "./sales";

const linkedProject = async (db: Db, erpId: number) => {
  const [link] = await db
    .select({ projectId: erpLinks.projectId })
    .from(erpLinks)
    .where(and(eq(erpLinks.kind, "project"), eq(erpLinks.erpId, erpId)));
  return link?.projectId ?? null;
};

async function nameOf(db: Db, staffId: string | null) {
  if (!staffId) return null;
  const [found] = await db.select({ name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.id, staffId));
  return found?.name ?? null;
}

export async function erpOverview(db: Db, erp: ErpSource | null): Promise<ErpOverview> {
  if (!erp) return { configured: false };
  const [me, list, staff, links, [state]] = await Promise.all([
    erp.me(),
    erp.projects(),
    matchStaff(db, erp),
    db.select().from(erpLinks).where(eq(erpLinks.kind, "project")),
    db.select().from(erpState),
  ]);
  const imported = new Map(links.map((link) => [link.erpId, link.projectId]));
  const ai = aiUser(erp, staff.theirs);
  return {
    configured: true,
    ai: erp.aiEmail ? { email: erp.aiEmail, name: ai?.name ?? null } : null,
    sending: state?.sendSince ? { since: state.sendSince.toISOString() } : null,
    newProjects: state?.newAfter != null ? { after: state.newAfter, by: await nameOf(db, state.newById) } : null,
    company: me.company,
    environment: me.environment,
    sync: { checkedAt: state?.checkedAt?.toISOString() ?? null, error: state?.error ?? null },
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
      .filter((user) => user.is_active && user.id !== ai?.id)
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
  const [{ project, tasks: allTasks, as_of_event_id: asOf }, contact, { matched, names }] = await Promise.all([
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

  const { manager, why } = await managerOf(db, project.project_manager, matched);
  if (why) notes.push(why);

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

  return { asOf, project, contact: { name, email, phone: contact?.phone?.trim() || null }, existing, manager, matched, names, cards, files, notes };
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
      owner: ownerOf(card, matched, manager, { id: actor.id, name: actor.name }).name,
    })),
    comments: cards.reduce((sum, card) => sum + card.comments.filter((c) => c.body_text.trim()).length, 0),
    files: found.files.length,
    notes: found.notes,
  };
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
  /** It arrived by itself, so the history does not say a person imported it. */
  { arrived = false } = {},
): Promise<ErpImportResult> {
  const chosen = parse(choice, input);
  const already = "That ERP project has already been imported";
  if (await linkedProject(db, erpId)) throw new AppError(409, already);
  const found = await gather(db, erp, erpId);
  const { asOf, project, contact, existing, manager, matched, names, cards, notes } = found;
  if (!existing && !contact.name && !chosen.clientId && !chosen.clientName) {
    throw new AppError(400, "The ERP has no client for this project. Choose one first.");
  }

  // Files are fetched first, so nothing is written here unless they could be.
  const stored: StoredFile[] = [];
  try {
    for (const { taskId, file } of found.files) {
      const bytes = await erp.file(taskId, file.id);
      const refusal = fileRefusal(file.name, bytes.byteLength);
      if (refusal) notes.push(`Left out: ${refusal}.`);
      else stored.push({ taskId, file, storageName: await storeFile(bytes), size: bytes.byteLength });
    }

    const result = await db.transaction(async (tx) => {
      // Two people pressing Import at once: the second waits here, then is told.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('erp-import'))`);
      if (await linkedProject(tx, erpId)) throw new AppError(409, already);

      const clientId = await settleClient(tx, actor, { existing, contact, chosen }, now);
      const view = projectView(project, matched, manager);
      const [created] = await tx
        .insert(projects)
        .values({
          clientId,
          bookTitle: project.name.slice(0, MAX_TITLE),
          description: textFromErp(project.description)?.slice(0, MAX_TEXT) ?? null,
          state: view.state,
          pmId: view.pmId,
          startDate: view.startDate,
          endDate: view.endDate,
          tags: project.tags.slice(0, 20),
          estimatedHours: project.estimated_hours ?? null,
          createdById: actor.id,
        })
        .returning({ id: projects.id });
      await tx.insert(aiHandsOff).values({ projectId: created.id, setById: actor.id });

      const link = linker(tx, created.id, now);
      await link("project", created.id, erpId, project.version, { view });
      const waits = "with AI hands off until its sales handoff is accepted";
      if (arrived) {
        await tx.insert(timelineEntries).values({
          projectId: created.id,
          occurredAt: now,
          recordedByType: "system",
          kind: "record_change",
          summary: `From the ERP: project #${erpId} arrived, ${waits}`,
        });
      } else await recordChange(tx, actor, created.id, `Imported from ERP project #${erpId}, ${waits}`);
      // Followed from no later than what was just read.
      await tx.update(erpState).set({ cursor: sql`least(${erpState.cursor}, ${asOf})` }).where(sql`${erpState.cursor} is not null`);

      const team = new Set(view.memberIds);
      const cardIds = new Map<number, string>();
      const commentIds = new Map<number, string>();
      let position: string | null = null;
      let commentCount = 0;
      const by = { id: actor.id, name: actor.name };

      for (const card of cards) {
        position = generateKeyBetween(position, null);
        const added = await insertCard(tx, {
          link,
          projectId: created.id,
          card,
          people: { matched, names },
          manager,
          by,
          position,
          now,
        });
        cardIds.set(card.id, added.taskId);
        for (const id of added.people) team.add(id);
        for (const [theirs, ours] of added.commentIds) commentIds.set(theirs, ours);
        commentCount += added.comments;
        await recordChange(tx, actor, created.id, `Imported from ERP card #${card.id}`, undefined, added.taskId);
      }

      for (const file of stored) {
        const commentId = (file.file.comment_id && commentIds.get(file.file.comment_id)) || null;
        await insertFile(tx, link, file, cardIds.get(file.taskId)!, commentId, matched);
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
    await noteSales(db, erp, result.projectId, erpId, now);
    return result;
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
