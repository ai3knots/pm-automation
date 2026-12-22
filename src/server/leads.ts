// Leads and clients: one record, found in the clients table.
// Who may see and change one is decided by `ensureActor` and `visibleLeadsWhere`. Every change is
// written to its history.
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  brands,
  clients,
  leadEvents,
  type LeadFieldChange,
  leadNotes,
  staffUsers,
} from "../db/schema";
import type { LeadDto, StaffDto } from "../lib/domain";
import { canEditLead, type LeadEventKind } from "../lib/leads";
import { type Actor, can, scopeOf } from "../lib/rbac";
import { isFrontSales, managesAccounts, STAFF_ROLES, worksLeads } from "../lib/roles";
import { ensureActor, visibleLeadsWhere } from "./access";
import { AppError } from "./errors";
import { endFactsFrom } from "./memory/facts";
import { getTeamIds } from "./org-chart";
import { parse, parseId } from "./validation";
import { leadCreateCommercial, leadNoteCreate, leadUpdateCommercial } from "./validation-commercial";

const owners = alias(staffUsers, "lead_owners");
const closers = alias(staffUsers, "lead_closers");

const select = (db: Db) =>
  db
    .select({
      lead: clients,
      ownerName: owners.name,
      closedByName: closers.name,
      brandName: brands.name,
    })
    .from(clients)
    .leftJoin(owners, eq(clients.ownerId, owners.id))
    .leftJoin(closers, eq(clients.closedById, closers.id))
    .leftJoin(brands, eq(clients.brandId, brands.id));

type Found = Awaited<ReturnType<typeof select>>[number];

export type CommercialLeadDto = LeadDto & {
  brandId: string | null;
  brandName: string | null;
};

function toDto({ lead, ownerName, closedByName, brandName }: Found): CommercialLeadDto {
  const { id, name, email, phone, preferredChannel, timeZone, notes, ownerId, status } = lead;
  return {
    id,
    name,
    email,
    phone,
    preferredChannel,
    timeZone,
    notes,
    ownerId,
    ownerName,
    status,
    doNotCall: lead.doNotCallAt !== null,
    closedAt: lead.closedAt?.toISOString() ?? null,
    closedByName,
    updatedAt: lead.updatedAt.toISOString(),
    brandId: lead.brandId,
    brandName,
  };
}

function requireLeadRead(actor: Actor) {
  if (!can(actor, "leads.read")) {
    throw new AppError(403, "Your role does not work with leads");
  }
}

function requireLeadWrite(actor: Actor) {
  if (!can(actor, "leads.write")) {
    throw new AppError(403, "Your role cannot edit leads");
  }
}

/** Any record, for services that have already decided the caller may have it. */
export async function getClient(db: Db, id: string): Promise<CommercialLeadDto> {
  const [found] = await select(db).where(eq(clients.id, parseId(id)));
  if (!found) throw new AppError(404, "Lead not found");
  return toDto(found);
}

export async function listLeads(
  db: Db,
  actorOrDto: Actor | StaffDto,
): Promise<CommercialLeadDto[]> {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadRead(actor);
  const vis = await visibleLeadsWhere(db, actor, "leads.read");

  const rows = await select(db)
    .where(vis)
    .orderBy(asc(clients.name));
  return rows.map(toDto);
}

/** One the actor may see. To anyone else it does not exist. */
export async function getLead(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
): Promise<CommercialLeadDto> {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadRead(actor);
  const vis = await visibleLeadsWhere(db, actor, "leads.read");
  const [found] = await select(db).where(and(eq(clients.id, parseId(id)), vis));
  if (!found) throw new AppError(404, "Lead not found");
  return toDto(found);
}

/** Whom this person may make the owner of a lead. */
export async function listLeadOwners(db: Db, actorOrDto: Actor | StaffDto) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadRead(actor);

  const assignScope = scopeOf(actor, "leads.assign");
  if (!assignScope && !managesAccounts(actor.role)) return [];

  if (assignScope === "all" || managesAccounts(actor.role)) {
    const takes = managesAccounts(actor.role) ? worksLeads : isFrontSales;
    return db
      .select({ id: staffUsers.id, name: staffUsers.name })
      .from(staffUsers)
      .where(and(eq(staffUsers.isActive, true), inArray(staffUsers.role, STAFF_ROLES.filter(takes))))
      .orderBy(asc(staffUsers.name));
  }

  // Downline scope: return active team members.
  const teamIds = await getTeamIds(db, actor.id);
  if (teamIds.length === 0) return [];
  return db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(and(eq(staffUsers.isActive, true), inArray(staffUsers.id, teamIds)))
    .orderBy(asc(staffUsers.name));
}

async function checkOwner(db: Db, actor: Actor, ownerId: string | null) {
  const assignScope = scopeOf(actor, "leads.assign");
  if (assignScope || managesAccounts(actor.role)) {
    if (ownerId === null) {
      if (managesAccounts(actor.role) || assignScope) return null;
      throw new AppError(400, "Choose who in front sales has this lead");
    }
    const allowed = await listLeadOwners(db, actor);
    const found = allowed.find((person) => person.id === ownerId);
    if (!found) throw new AppError(400, "That person cannot be given this lead");
    return found.name;
  }
  if (ownerId === null) return null;
  if (ownerId !== actor.id) throw new AppError(403, "Only a head can give a lead to someone else");
  return actor.name;
}

// Said without naming the other record, which the person may not be allowed to see.
async function checkEmail(db: Db, email: string | null | undefined, ownId?: string) {
  if (!email) return;
  const [other] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`lower(${clients.email}) = ${email.toLowerCase()}`);
  if (other && other.id !== ownId) {
    throw new AppError(
      409,
      "A lead with that email is already recorded. If you cannot find it, ask your head or account management.",
    );
  }
}

const record = (
  db: Db,
  actor: Pick<Actor, "id">,
  clientId: string,
  kind: LeadEventKind,
  summary: string,
  changes?: LeadFieldChange[],
) =>
  db.insert(leadEvents).values({
    clientId,
    actorId: actor.id,
    kind,
    summary,
    changes: changes && changes.length > 0 ? changes : null,
  });

function serializeVal(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string" || typeof v === "number") return v;
  return String(v);
}

export async function createLead(db: Db, actorOrDto: Actor | StaffDto, input: unknown) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const { paid, ownerId, ...values } = parse(leadCreateCommercial, input);
  if (paid && !can(actor, "client_comms.write")) {
    throw new AppError(403, "Only account management can add someone as already paid");
  }

  return db.transaction(async (tx) => {
    const owner =
      ownerId !== undefined
        ? ownerId
        : can(actor, "leads.assign")
          ? null
          : actor.id;
    await checkOwner(tx, actor, owner);
    await checkEmail(tx, values.email);

    const isPaid = Boolean(paid);

    const [row] = await tx
      .insert(clients)
      .values({
        ...values,
        ownerId: owner,
        status: isPaid ? "closed" : "open",
        ...(isPaid ? { closedAt: new Date(), closedById: actor.id } : {}),
      })
      .returning();

    await record(
      tx,
      actor,
      row.id,
      "created",
      isPaid ? "Added as already paid" : "Lead added",
    );
    return getClient(tx, row.id);
  });
}

const DIFFABLE_FIELDS: Record<string, string> = {
  name: "name",
  email: "email",
  phone: "phone",
  preferredChannel: "preferred channel",
  timeZone: "time zone",
  notes: "notes",
  brandId: "brand",
};

/** Reads a record the actor may see and holds it until the transaction ends. */
async function lockLead(db: Db, actor: Actor, id: string) {
  const vis = await visibleLeadsWhere(db, actor, "leads.read");
  const [row] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, parseId(id)), vis))
    .for("update");
  if (!row) throw new AppError(404, "Lead not found");
  return row;
}

export async function updateLead(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const values = parse(leadUpdateCommercial, input);

  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (!canEditLead(actor.role, before.status) && !can(actor, "leads.write", "assigned")) {
      throw new AppError(403, "A closed lead is looked after by account management");
    }

    const nextPatch: Record<string, unknown> = { ...values };
    const changes: LeadFieldChange[] = [];
    const changedLabels: string[] = [];
    for (const [key, label] of Object.entries(DIFFABLE_FIELDS)) {
      if (nextPatch[key] === undefined) continue;
      const fromVal = serializeVal(before[key as keyof typeof before]);
      const toVal = serializeVal(nextPatch[key]);
      if (fromVal !== toVal) {
        changes.push({ field: key, from: fromVal, to: toVal });
        changedLabels.push(label);
      }
    }

    const moved = values.ownerId !== undefined && values.ownerId !== before.ownerId;
    if (changes.length === 0 && !moved) return getClient(tx, before.id);

    const ownerName = moved ? await checkOwner(tx, actor, values.ownerId ?? null) : null;
    if (values.email !== undefined && values.email !== before.email) {
      await checkEmail(tx, values.email, before.id);
    }

    await tx.update(clients).set(nextPatch).where(eq(clients.id, before.id));

    if (changes.length > 0) {
      await record(
        tx,
        actor,
        before.id,
        "updated",
        `Changed ${changedLabels.join(", ")}`,
        changes,
      );
    }
    if (moved) {
      await record(
        tx,
        actor,
        before.id,
        "assigned",
        ownerName ? `Given to ${ownerName}` : "Owner removed",
        [{ field: "ownerId", from: before.ownerId, to: values.ownerId ?? null }],
      );
    }
    return getClient(tx, before.id);
  });
}

export async function closeLead(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (before.status === "closed") throw new AppError(409, "This lead is already closed");
    await tx
      .update(clients)
      .set({
        status: "closed",
        closedAt: new Date(),
        closedById: actor.id,
      })
      .where(eq(clients.id, before.id));
    await record(tx, actor, before.id, "closed", "Marked closed (paid)", [
      { field: "status", from: before.status, to: "closed" },
    ]);
    return getClient(tx, before.id);
  });
}

export async function reopenLead(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "leads.reopen") && !actor.traits.isSystemAdmin) {
    throw new AppError(403, "Only an admin can reopen a closed lead");
  }
  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (before.status === "open") throw new AppError(409, "This lead is already open");
    await tx
      .update(clients)
      .set({
        status: "open",
        closedAt: null,
        closedById: null,
      })
      .where(eq(clients.id, before.id));
    await record(tx, actor, before.id, "reopened", "Reopened", [
      { field: "status", from: before.status, to: "open" },
    ]);
    return getClient(tx, before.id);
  });
}

export async function listLeadNotes(db: Db, actorOrDto: Actor | StaffDto, clientId: string) {
  const lead = await getLead(db, actorOrDto, clientId);
  const rows = await db
    .select({
      note: leadNotes,
      authorName: staffUsers.name,
    })
    .from(leadNotes)
    .innerJoin(staffUsers, eq(leadNotes.authorId, staffUsers.id))
    .where(and(eq(leadNotes.clientId, lead.id), isNull(leadNotes.deletedAt)))
    .orderBy(desc(leadNotes.createdAt));

  return rows.map(({ note, authorName }) => ({
    id: note.id,
    clientId: note.clientId,
    authorId: note.authorId,
    authorName,
    body: note.body,
    channel: note.channel,
    createdAt: note.createdAt.toISOString(),
    editedAt: note.editedAt?.toISOString() ?? null,
  }));
}

export async function createLeadNote(
  db: Db,
  actorOrDto: Actor | StaffDto,
  clientId: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const lead = await getLead(db, actor, clientId);
  const values = parse(leadNoteCreate, input);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(leadNotes)
      .values({
        clientId: lead.id,
        authorId: actor.id,
        body: values.body,
        channel: values.channel,
      })
      .returning();

    return {
      id: row.id,
      clientId: row.clientId,
      authorId: row.authorId,
      authorName: actor.name,
      body: row.body,
      channel: row.channel,
      createdAt: row.createdAt.toISOString(),
      editedAt: null,
    };
  });
}

export async function deleteLeadNote(
  db: Db,
  actorOrDto: Actor | StaffDto,
  clientId: string,
  noteId: string,
) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const lead = await getLead(db, actor, clientId);
  const nid = parseId(noteId);

  const [existing] = await db
    .select()
    .from(leadNotes)
    .where(and(eq(leadNotes.id, nid), eq(leadNotes.clientId, lead.id), isNull(leadNotes.deletedAt)));
  if (!existing) throw new AppError(404, "Note not found");
  if (existing.authorId !== actor.id && !actor.traits.isSystemAdmin) {
    throw new AppError(403, "You can only delete your own notes");
  }

  await db.transaction(async (tx) => {
    await tx.update(leadNotes).set({ deletedAt: new Date() }).where(eq(leadNotes.id, nid));
    await endFactsFrom(tx, nid, "The note it came from was deleted");
  });
  return { ok: true };
}
