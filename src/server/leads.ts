// Leads and clients: one record, found in the clients table.
// Enforces 4-tier RBAC via `ensureActor` + `visibleLeadsWhere`, multi-stage funnel,
// attribution, lead notes, structured event diffs, and atomic Open Pool claim/release.
import { and, asc, desc, eq, ilike, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import {
  brands,
  clients,
  leadEvents,
  type LeadFieldChange,
  leadNotes,
  leadSources,
  staffUsers,
} from "../db/schema";
import type { LeadDto, LeadEventDto, StaffDto } from "../lib/domain";
import { canEditLead, type LeadEventKind, type LeadStage } from "../lib/leads";
import { type Actor, can, scopeOf } from "../lib/rbac";
import { isFrontSales, managesAccounts, STAFF_ROLES, worksLeads } from "../lib/roles";
import { ensureActor, visibleLeadsWhere } from "./access";
import { AppError } from "./errors";
import { getTeamIds } from "./org-chart";
import { parse, parseId } from "./validation";
import {
  leadCreateCommercial,
  leadNoteCreate,
  leadNoteUpdate,
  leadReleaseSchema,
  leadUpdateCommercial,
} from "./validation-commercial";

const owners = alias(staffUsers, "lead_owners");
const closers = alias(staffUsers, "lead_closers");

const select = (db: Db) =>
  db
    .select({
      lead: clients,
      ownerName: owners.name,
      closedByName: closers.name,
      brandName: brands.name,
      sourceName: leadSources.name,
    })
    .from(clients)
    .leftJoin(owners, eq(clients.ownerId, owners.id))
    .leftJoin(closers, eq(clients.closedById, closers.id))
    .leftJoin(brands, eq(clients.brandId, brands.id))
    .leftJoin(leadSources, eq(clients.sourceId, leadSources.id));

type Found = Awaited<ReturnType<typeof select>>[number];

export type CommercialLeadDto = LeadDto & {
  leadStage: LeadStage;
  brandId: string | null;
  brandName: string | null;
  sourceId: string | null;
  sourceName: string | null;
  gclid: string | null;
  keyword: string | null;
  campaign: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  landingPage: string | null;
  nextFollowUpAt: string | null;
  lastContactedAt: string | null;
  lostReason: string | null;
  poolEnteredAt: string | null;
};

function toDto({ lead, ownerName, closedByName, brandName, sourceName }: Found): CommercialLeadDto {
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
    leadStage: lead.leadStage,
    brandId: lead.brandId,
    brandName,
    sourceId: lead.sourceId,
    sourceName,
    gclid: lead.gclid,
    keyword: lead.keyword,
    campaign: lead.campaign,
    utmSource: lead.utmSource,
    utmMedium: lead.utmMedium,
    landingPage: lead.landingPage,
    nextFollowUpAt: lead.nextFollowUpAt?.toISOString() ?? null,
    lastContactedAt: lead.lastContactedAt?.toISOString() ?? null,
    lostReason: lead.lostReason,
    poolEnteredAt: lead.poolEnteredAt?.toISOString() ?? null,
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

export type ListLeadsFilter = {
  status?: "open" | "closed";
  leadStage?: LeadStage;
  brandId?: string;
  sourceId?: string;
  ownerId?: string;
  openPool?: boolean;
  search?: string;
};

/** Any record, for services that have already decided the caller may have it. */
export async function getClient(db: Db, id: string): Promise<CommercialLeadDto> {
  const [found] = await select(db).where(eq(clients.id, parseId(id)));
  if (!found) throw new AppError(404, "Lead not found");
  return toDto(found);
}

export async function listLeads(
  db: Db,
  actorOrDto: Actor | StaffDto,
  filters: ListLeadsFilter = {},
): Promise<CommercialLeadDto[]> {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadRead(actor);
  const vis = await visibleLeadsWhere(db, actor, "leads.read");

  const clauses: SQL[] = [];
  if (vis) clauses.push(vis);
  if (filters.status) clauses.push(eq(clients.status, filters.status));
  if (filters.leadStage) clauses.push(eq(clients.leadStage, filters.leadStage));
  if (filters.brandId) clauses.push(eq(clients.brandId, parseId(filters.brandId)));
  if (filters.sourceId) clauses.push(eq(clients.sourceId, parseId(filters.sourceId)));
  if (filters.ownerId) clauses.push(eq(clients.ownerId, parseId(filters.ownerId)));
  if (filters.openPool) {
    clauses.push(
      sql`(${clients.status} = 'open' and ${clients.ownerId} is null and ${clients.leadStage} not in ('lost', 'unqualified'))`,
    );
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    clauses.push(or(ilike(clients.name, q), ilike(clients.email, q), ilike(clients.phone, q))!);
  }

  const rows = await select(db)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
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

export async function listLeadHistory(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
): Promise<(LeadEventDto & { kind: LeadEventKind; changes: LeadFieldChange[] | null })[]> {
  const lead = await getLead(db, actorOrDto, id);
  const rows = await db
    .select({ event: leadEvents, who: staffUsers.name })
    .from(leadEvents)
    .innerJoin(staffUsers, eq(leadEvents.actorId, staffUsers.id))
    .where(eq(leadEvents.clientId, lead.id))
    .orderBy(desc(leadEvents.sequence));
  return rows.map(({ event, who }) => ({
    id: event.id,
    who,
    summary: event.summary,
    at: event.createdAt.toISOString(),
    kind: event.kind,
    changes: event.changes,
  }));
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
  if ((paid || values.leadStage === "won") && !can(actor, "client_comms.write")) {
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

    const isPaid = Boolean(paid) || values.leadStage === "won";
    const stage: LeadStage = isPaid ? "won" : (values.leadStage ?? "new");
    const lostReason = stage === "lost" ? (values.lostReason ?? null) : null;

    const [row] = await tx
      .insert(clients)
      .values({
        ...values,
        ownerId: owner,
        poolEnteredAt: !isPaid && owner === null ? new Date() : null,
        status: isPaid ? "closed" : "open",
        leadStage: stage,
        lostReason,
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
  leadStage: "stage",
  brandId: "brand",
  sourceId: "source",
  gclid: "gclid",
  keyword: "keyword",
  campaign: "campaign",
  utmSource: "utm source",
  utmMedium: "utm medium",
  landingPage: "landing page",
  nextFollowUpAt: "next follow-up",
  lostReason: "lost reason",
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

    // Enforce status/stage & lostReason invariants
    const nextPatch: Record<string, unknown> = { ...values };
    if (values.leadStage !== undefined) {
      if (values.leadStage === "won" && before.status !== "closed") {
        nextPatch.status = "closed";
        nextPatch.closedAt = new Date();
        nextPatch.closedById = actor.id;
      } else if (values.leadStage !== "won" && before.status === "closed") {
        throw new AppError(409, "Use reopen to move a closed lead back to an open stage");
      }
      if (values.leadStage !== "lost") {
        nextPatch.lostReason = null;
      }
    }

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
    if (moved) {
      nextPatch.poolEnteredAt = values.ownerId === null ? new Date() : null;
    }
    if (values.email !== undefined && values.email !== before.email) {
      await checkEmail(tx, values.email, before.id);
    }

    await tx.update(clients).set(nextPatch).where(eq(clients.id, before.id));

    const stageChanged = changes.some((c) => c.field === "leadStage");
    if (changes.length > 0) {
      await record(
        tx,
        actor,
        before.id,
        stageChanged ? "stage_changed" : "updated",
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
        leadStage: "won",
        lostReason: null,
        closedAt: new Date(),
        closedById: actor.id,
      })
      .where(eq(clients.id, before.id));
    await record(tx, actor, before.id, "closed", "Marked closed (paid)", [
      { field: "status", from: before.status, to: "closed" },
      { field: "leadStage", from: before.leadStage, to: "won" },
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
        leadStage: "follow_up",
        closedAt: null,
        closedById: null,
      })
      .where(eq(clients.id, before.id));
    await record(tx, actor, before.id, "reopened", "Reopened", [
      { field: "status", from: before.status, to: "open" },
      { field: "leadStage", from: before.leadStage, to: "follow_up" },
    ]);
    return getClient(tx, before.id);
  });
}

/**
 * Atomically claims an unowned lead from the Open Pool.
 * Uses `WHERE owner_id IS NULL RETURNING *` and throws 409 on race.
 */
export async function claimLead(db: Db, actorOrDto: Actor | StaffDto, id: string) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const leadId = parseId(id);

  return db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(clients)
      .set({
        ownerId: actor.id,
        poolEnteredAt: null,
      })
      .where(
        and(
          eq(clients.id, leadId),
          eq(clients.status, "open"),
          isNull(clients.ownerId),
          sql`${clients.leadStage} not in ('lost', 'unqualified')`,
        ),
      )
      .returning();

    if (!claimed) {
      const [exists] = await tx
        .select({ id: clients.id })
        .from(clients)
        .where(eq(clients.id, leadId));
      if (!exists) throw new AppError(404, "Lead not found");
      throw new AppError(409, "This lead has already been claimed or is not in the open pool");
    }

    await record(tx, actor, leadId, "claimed", `Claimed from Open Pool by ${actor.name}`, [
      { field: "ownerId", from: null, to: actor.id },
    ]);
    return getClient(tx, leadId);
  });
}

/** Releases an owned open lead back into the Open Pool. */
export async function releaseLead(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown = {},
) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const { reason } = parse(leadReleaseSchema, input);

  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (before.status !== "open") {
      throw new AppError(409, "Closed leads cannot be released to the open pool");
    }
    if (before.ownerId === null) {
      throw new AppError(409, "This lead is already in the open pool");
    }
    const canReassign = Boolean(scopeOf(actor, "leads.assign"));
    if (before.ownerId !== actor.id && !canReassign && !actor.traits.isSystemAdmin) {
      throw new AppError(403, "You can only release your own leads");
    }

    await tx
      .update(clients)
      .set({
        ownerId: null,
        poolEnteredAt: new Date(),
      })
      .where(eq(clients.id, before.id));

    await record(
      tx,
      actor,
      before.id,
      "released",
      reason ? `Released to Open Pool: ${reason}` : "Released to Open Pool",
      [{ field: "ownerId", from: before.ownerId, to: null }],
    );
    return getClient(tx, before.id);
  });
}

// ---------------------------------------------------------------------------
// Lead Notes CRUD
// ---------------------------------------------------------------------------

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
    nextFollowUpAt: note.nextFollowUpAt?.toISOString() ?? null,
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
        nextFollowUpAt: values.nextFollowUpAt ?? null,
      })
      .returning();

    const leadPatch: Record<string, unknown> = {};
    if (values.channel !== "note") {
      leadPatch.lastContactedAt = new Date();
    }
    if (values.nextFollowUpAt !== undefined) {
      leadPatch.nextFollowUpAt = values.nextFollowUpAt;
    }
    if (Object.keys(leadPatch).length > 0) {
      await tx.update(clients).set(leadPatch).where(eq(clients.id, lead.id));
    }

    return {
      id: row.id,
      clientId: row.clientId,
      authorId: row.authorId,
      authorName: actor.name,
      body: row.body,
      channel: row.channel,
      nextFollowUpAt: row.nextFollowUpAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      editedAt: null,
    };
  });
}

export async function updateLeadNote(
  db: Db,
  actorOrDto: Actor | StaffDto,
  clientId: string,
  noteId: string,
  input: unknown,
) {
  const actor = await ensureActor(db, actorOrDto);
  requireLeadWrite(actor);
  const lead = await getLead(db, actor, clientId);
  const values = parse(leadNoteUpdate, input);
  const nid = parseId(noteId);

  const [existing] = await db
    .select()
    .from(leadNotes)
    .where(and(eq(leadNotes.id, nid), eq(leadNotes.clientId, lead.id), isNull(leadNotes.deletedAt)));
  if (!existing) throw new AppError(404, "Note not found");
  if (existing.authorId !== actor.id && !actor.traits.isSystemAdmin) {
    throw new AppError(403, "You can only edit your own notes");
  }

  const [row] = await db
    .update(leadNotes)
    .set({ ...values, editedAt: new Date() })
    .where(eq(leadNotes.id, nid))
    .returning();

  return {
    id: row.id,
    clientId: row.clientId,
    authorId: row.authorId,
    authorName: actor.name,
    body: row.body,
    channel: row.channel,
    nextFollowUpAt: row.nextFollowUpAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
  };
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

  await db.update(leadNotes).set({ deletedAt: new Date() }).where(eq(leadNotes.id, nid));
  return { ok: true };
}
