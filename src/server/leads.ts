// Leads and clients: one record, found in the clients table. Account management
// sees them all; the Front Sales Head every open one and those front sales brought
// in; a Front Seller only their own.
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Db } from "../db/client";
import { clients, leadEvents, staffUsers } from "../db/schema";
import type { LeadDto, LeadEventDto, StaffDto } from "../lib/domain";
import { canEditLead, type LeadEventKind } from "../lib/leads";
import {
  headsFrontSales,
  isAdmin,
  isFrontSales,
  managesAccounts,
  STAFF_ROLES,
  worksLeads,
} from "../lib/roles";
import { AppError } from "./errors";
import { leadCreate, leadUpdate, parse, parseId } from "./validation";

const owners = alias(staffUsers, "lead_owners");
const closers = alias(staffUsers, "lead_closers");

const select = (db: Db) =>
  db
    .select({ lead: clients, ownerName: owners.name, closedByName: closers.name })
    .from(clients)
    .leftJoin(owners, eq(clients.ownerId, owners.id))
    .leftJoin(closers, eq(clients.closedById, closers.id));

type Found = Awaited<ReturnType<typeof select>>[number];

function toDto({ lead, ownerName, closedByName }: Found): LeadDto {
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
  };
}

function requireLeadWork(actor: StaffDto) {
  if (!worksLeads(actor.role)) throw new AppError(403, "Your role does not work with leads");
}

/** The condition for what this person may see. Nothing: everything. */
function visibleTo(db: Db, actor: StaffDto) {
  requireLeadWork(actor);
  if (managesAccounts(actor.role)) return undefined;
  if (!headsFrontSales(actor.role)) return eq(clients.ownerId, actor.id);
  const sellers = db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(inArray(staffUsers.role, STAFF_ROLES.filter(isFrontSales)));
  return or(eq(clients.status, "open"), inArray(clients.ownerId, sellers));
}

/** Any record, for services that have already decided the caller may have it. */
export async function getClient(db: Db, id: string) {
  const [found] = await select(db).where(eq(clients.id, parseId(id)));
  if (!found) throw new AppError(404, "Lead not found");
  return toDto(found);
}

export async function listLeads(db: Db, actor: StaffDto) {
  const rows = await select(db).where(visibleTo(db, actor)).orderBy(asc(clients.name));
  return rows.map(toDto);
}

/** One the actor may see. To anyone else it does not exist. */
export async function getLead(db: Db, actor: StaffDto, id: string) {
  const [found] = await select(db).where(and(eq(clients.id, parseId(id)), visibleTo(db, actor)));
  if (!found) throw new AppError(404, "Lead not found");
  return toDto(found);
}

export async function listLeadHistory(db: Db, actor: StaffDto, id: string): Promise<LeadEventDto[]> {
  const lead = await getLead(db, actor, id);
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
  }));
}

/** Whom this person may make the owner of a lead. A Front Seller: nobody but themselves. */
export async function listLeadOwners(db: Db, actor: StaffDto) {
  requireLeadWork(actor);
  if (!managesAccounts(actor.role) && !headsFrontSales(actor.role)) return [];
  const takes = managesAccounts(actor.role) ? worksLeads : isFrontSales;
  return db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(and(eq(staffUsers.isActive, true), inArray(staffUsers.role, STAFF_ROLES.filter(takes))))
    .orderBy(asc(staffUsers.name));
}

async function checkOwner(db: Db, actor: StaffDto, ownerId: string | null) {
  if (managesAccounts(actor.role) || headsFrontSales(actor.role)) {
    if (ownerId === null) {
      if (managesAccounts(actor.role)) return null;
      throw new AppError(400, "Choose who in front sales has this lead");
    }
    const allowed = await listLeadOwners(db, actor);
    const found = allowed.find((person) => person.id === ownerId);
    if (!found) throw new AppError(400, "That person cannot be given this lead");
    return found.name;
  }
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

const record = (db: Db, actor: StaffDto, clientId: string, kind: LeadEventKind, summary: string) =>
  db.insert(leadEvents).values({ clientId, actorId: actor.id, kind, summary });

export async function createLead(db: Db, actor: StaffDto, input: unknown) {
  requireLeadWork(actor);
  const { paid, ownerId, ...values } = parse(leadCreate, input);
  if (paid && !managesAccounts(actor.role)) {
    throw new AppError(403, "Only account management can add someone as already paid");
  }
  return db.transaction(async (tx) => {
    // Front sales keep what they add unless a head hands it on.
    const owner = ownerId ?? (managesAccounts(actor.role) ? null : actor.id);
    await checkOwner(tx, actor, owner);
    await checkEmail(tx, values.email);
    const [row] = await tx
      .insert(clients)
      .values({
        ...values,
        ownerId: owner,
        ...(paid ? { status: "closed" as const, closedAt: new Date(), closedById: actor.id } : {}),
      })
      .returning();
    await record(tx, actor, row.id, "created", paid ? "Added as already paid" : "Lead added");
    return getClient(tx, row.id);
  });
}

const FIELD_LABELS = {
  name: "name",
  email: "email",
  phone: "phone",
  preferredChannel: "preferred channel",
  timeZone: "time zone",
  notes: "notes",
} as const;

/** Reads a record the actor may see and holds it until the transaction ends. */
async function lockLead(db: Db, actor: StaffDto, id: string) {
  const [row] = await db
    .select()
    .from(clients)
    .where(and(eq(clients.id, parseId(id)), visibleTo(db, actor)))
    .for("update");
  if (!row) throw new AppError(404, "Lead not found");
  return row;
}

export async function updateLead(db: Db, actor: StaffDto, id: string, input: unknown) {
  const values = parse(leadUpdate, input);
  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (!canEditLead(actor.role, before.status)) {
      throw new AppError(403, "A closed lead is looked after by account management");
    }
    const changed = (Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[]).filter(
      (key) => values[key] !== undefined && values[key] !== before[key],
    );
    const moved = values.ownerId !== undefined && values.ownerId !== before.ownerId;
    if (changed.length === 0 && !moved) return getClient(tx, before.id);
    const ownerName = moved ? await checkOwner(tx, actor, values.ownerId ?? null) : null;
    if (changed.includes("email")) await checkEmail(tx, values.email, before.id);
    await tx.update(clients).set(values).where(eq(clients.id, before.id));
    if (changed.length > 0) {
      const names = changed.map((key) => FIELD_LABELS[key]).join(", ");
      await record(tx, actor, before.id, "updated", `Changed ${names}`);
    }
    if (moved) {
      await record(tx, actor, before.id, "assigned", ownerName ? `Given to ${ownerName}` : "Owner removed");
    }
    return getClient(tx, before.id);
  });
}

export async function closeLead(db: Db, actor: StaffDto, id: string) {
  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (before.status === "closed") throw new AppError(409, "This lead is already closed");
    await tx
      .update(clients)
      .set({ status: "closed", closedAt: new Date(), closedById: actor.id })
      .where(eq(clients.id, before.id));
    await record(tx, actor, before.id, "closed", "Marked closed (paid)");
    return getClient(tx, before.id);
  });
}

export async function reopenLead(db: Db, actor: StaffDto, id: string) {
  if (!isAdmin(actor.role)) throw new AppError(403, "Only an admin can reopen a closed lead");
  return db.transaction(async (tx) => {
    const before = await lockLead(tx, actor, id);
    if (before.status === "open") throw new AppError(409, "This lead is already open");
    await tx
      .update(clients)
      .set({ status: "open", closedAt: null, closedById: null })
      .where(eq(clients.id, before.id));
    await record(tx, actor, before.id, "reopened", "Reopened");
    return getClient(tx, before.id);
  });
}
