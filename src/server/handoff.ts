// The front sales handoff: what sales recorded, which brief forms they sent, and what
// was promised. The PM accepts it or sends it back. Staff only.
import { isDeepStrictEqual } from "node:util";

import { and, asc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  aiHandsOff,
  briefs,
  clients,
  discoveryNotes,
  erpLinks,
  handoffs,
  projectPlans,
  projects,
  type RecordChange,
  staffUsers,
  tasks,
} from "../db/schema";
import { canReview } from "../lib/client-task";
import { promisedCard } from "../lib/card-brief";
import { dateIn, formatDate } from "../lib/dates";
import type { StaffDto } from "../lib/domain";
import {
  DATE_FLEXIBILITY_LABELS,
  HANDOFF_FIELDS,
  handoffReviewTitle,
  type HandoffFieldKey,
  INTEREST_LABELS,
  PAYMENT_STATUS_LABELS,
  RISK_FLAG_LABELS,
  SALES_FORM_STATE_LABELS,
  SALES_FORM_TYPES,
  type SalesFormState,
} from "../lib/handoff";
import { handoffChecks } from "../lib/handoff-checks";
import {
  BRIEF_TYPE_LABELS,
  type BriefStatus,
  type BriefType,
  MANUSCRIPT_STATUS_LABELS,
} from "../lib/intake";
import type { HandoffDto } from "../lib/intake-types";
import { holdsSecret, SCREEN_REASON_LABELS, screenText } from "../lib/screen";
import { answersForClient } from "./account-team";
import { AppError } from "./errors";
import {
  handoffAccept,
  handoffReturn,
  handoffUpdate,
  spokenPromisesApproval,
} from "./intake-validation";
import { notify } from "./notifications";
import { businessTimeZone } from "./time-zone";
import { recordChange, requireProject } from "./timeline";
import { parse } from "./validation";

/** An empty list means "none", which is an answer. Null means nobody has said. */
const listValue = (items: string[] | null | undefined) =>
  items ? items.join("; ") || "None" : null;

/** What a brief's status says about the form, in front sales' words. Null: undecided. */
export function salesStateOf(status: BriefStatus | undefined): SalesFormState | null {
  if (!status || status === "not_sent") return null;
  if (status === "not_needed") return "not_sent";
  if (status === "submitted" || status === "accepted") return "received";
  return "sent";
}

function toDetails(row: typeof handoffs.$inferSelect): NonNullable<HandoffDto["details"]> {
  return {
    manuscriptStatus: row.manuscriptStatus,
    manuscriptWordCount: row.manuscriptWordCount,
    manuscriptNotes: row.manuscriptNotes,
    clientExpectations: row.clientExpectations,
    promises: row.promises,
    futureRequirements: row.futureRequirements,
    targetDate: row.targetDate,
    dateFlexibility: row.dateFlexibility as NonNullable<HandoffDto["details"]>["dateFlexibility"],
    revisionTerms: row.revisionTerms as NonNullable<HandoffDto["details"]>["revisionTerms"],
    deliverablesPromised: row.deliverablesPromised,
    extrasGiven: row.extrasGiven,
    addons: row.addons,
    paymentStatus: row.paymentStatus as NonNullable<HandoffDto["details"]>["paymentStatus"],
    workMayStartUnpaid: row.workMayStartUnpaid,
    contactDays: row.contactDays as NonNullable<HandoffDto["details"]>["contactDays"],
    contactHours: row.contactHours,
    language: row.language,
    riskFlags: row.riskFlags as NonNullable<HandoffDto["details"]>["riskFlags"],
    needsSignoff: row.needsSignoff,
    signoffNote: row.signoffNote,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getHandoff(db: Db, projectId: string): Promise<HandoffDto> {
  const id = await requireProject(db, projectId);
  const [{ project, client }] = await db
    .select({ project: projects, client: clients })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, id));
  const [found] = await db
    .select({ handoff: handoffs, confirmedBy: staffUsers.name })
    .from(handoffs)
    .leftJoin(staffUsers, eq(handoffs.confirmedById, staffUsers.id))
    .where(eq(handoffs.projectId, id));
  const handoff = found?.handoff ?? null;
  let submittedBy: string | null = null;
  if (handoff?.submittedById) {
    const [who] = await db
      .select({ name: staffUsers.name })
      .from(staffUsers)
      .where(eq(staffUsers.id, handoff.submittedById));
    submittedBy = who?.name ?? null;
  }
  // A finished plan was still bought. Only a cancelled one was not.
  const purchases = await db
    .select({ name: projectPlans.name, inclusions: projectPlans.inclusions })
    .from(projectPlans)
    .where(and(eq(projectPlans.projectId, id), ne(projectPlans.status, "cancelled")))
    .orderBy(asc(projectPlans.createdAt));
  const briefRows = await db
    .select({ type: briefs.type, status: briefs.status })
    .from(briefs)
    .where(eq(briefs.projectId, id));
  const forms = Object.fromEntries(
    SALES_FORM_TYPES.map((type) => [
      type,
      salesStateOf(briefRows.find((b) => b.type === type)?.status),
    ]),
  ) as HandoffDto["forms"];
  const formsDecided = SALES_FORM_TYPES.every((type) => forms[type] !== null);
  const [started] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, id),
        isNotNull(tasks.clientType),
        inArray(tasks.stage, ["in_progress", "review", "revisions", "ready"]),
      ),
    )
    .limit(1);

  const words = handoff?.manuscriptWordCount;
  const flexibility = handoff?.dateFlexibility as keyof typeof DATE_FLEXIBILITY_LABELS | null | undefined;
  const risk = handoff?.riskFlags as (keyof typeof RISK_FLAG_LABELS)[] | null | undefined;
  const values: Record<HandoffFieldKey, string | null> = {
    clientName: client.name,
    bookTitle: project.bookTitle,
    genre: project.genre,
    packagePurchased: purchases.map((p) => p.name).join("; ") || project.package,
    manuscriptStatus: handoff?.manuscriptStatus
      ? MANUSCRIPT_STATUS_LABELS[handoff.manuscriptStatus] +
        (words === null || words === undefined ? "" : `, ${words} words`)
      : null,
    briefForms: formsDecided
      ? SALES_FORM_TYPES.map(
          (type) => `${BRIEF_TYPE_LABELS[type]}: ${SALES_FORM_STATE_LABELS[forms[type]!]}`,
        ).join("; ")
      : null,
    // No deadline is an answer. Otherwise a date is needed, and how firm it is rides along.
    deadline:
      flexibility === "none"
        ? DATE_FLEXIBILITY_LABELS.none
        : handoff?.targetDate
          ? `${handoff.targetDate}${flexibility ? ` (${DATE_FLEXIBILITY_LABELS[flexibility].toLowerCase()})` : ""}`
          : null,
    deliverables: listValue(handoff?.deliverablesPromised),
    paymentStatus: handoff?.paymentStatus
      ? PAYMENT_STATUS_LABELS[handoff.paymentStatus as keyof typeof PAYMENT_STATUS_LABELS]
      : null,
    riskFlags: risk ? risk.map((f) => RISK_FLAG_LABELS[f]).join("; ") || "None" : null,
  };
  const fields = HANDOFF_FIELDS.map(({ key, label }) => ({ key, label, value: values[key] }));
  const details = handoff && toDetails(handoff);

  return {
    projectId: id,
    status: handoff?.status ?? "draft",
    confirmedBy: found?.confirmedBy ?? null,
    confirmedAt: handoff?.confirmedAt?.toISOString() ?? null,
    details,
    source: (handoff?.source as HandoffDto["source"]) ?? "app",
    submittedBy,
    submittedAt: handoff?.submittedAt?.toISOString() ?? null,
    returnedReason: handoff?.returnedReason ?? null,
    openItems: handoff?.openItems ?? [],
    forms,
    checks: handoffChecks({
      deliverables: handoff?.deliverablesPromised ?? null,
      planLines: purchases.flatMap((p) => p.inclusions),
      revisionTerms: details?.revisionTerms ?? null,
      extrasGiven: handoff?.extrasGiven ?? null,
      needsSignoff: handoff?.needsSignoff ?? null,
      targetDate: handoff?.targetDate ?? null,
      dateFlexibility: details?.dateFlexibility ?? null,
      paymentStatus: details?.paymentStatus ?? null,
      workMayStartUnpaid: handoff?.workMayStartUnpaid ?? null,
      workStarted: started !== undefined,
      riskFlags: handoff?.riskFlags ?? null,
      today: dateIn(businessTimeZone(), new Date()),
    }),
    spokenPromises: (handoff?.promises ?? []).filter((p) => handoff?.spokenPromises?.includes(p)),
    promisesDecided: !handoff?.promises?.length || handoff.promisesReviewedAt !== null,
    fields,
    missing: fields.filter((f) => !f.value).map((f) => f.label),
  };
}

const FIELD_LABELS = {
  manuscriptStatus: "Manuscript status",
  manuscriptWordCount: "Word count",
  manuscriptNotes: "Manuscript notes",
  clientExpectations: "Client expectations",
  promises: "Promises made",
  futureRequirements: "Future requirements",
  targetDate: "Target date",
  dateFlexibility: "Date flexibility",
  revisionTerms: "Revision terms",
  deliverablesPromised: "Promised deliverables",
  extrasGiven: "Free items or discounts",
  addons: "Add-ons discussed",
  paymentStatus: "Payment status",
  workMayStartUnpaid: "Work may start before the final payment",
  contactDays: "Best contact days",
  contactHours: "Best contact hours",
  language: "Language",
  riskFlags: "Risk flags",
  needsSignoff: "Needs PM sign-off",
  signoffNote: "Sign-off note",
} as const;
type ColumnField = keyof typeof FIELD_LABELS;

/** Never written into the timeline, which other tools read. */
const INTERNAL_FIELDS = new Set<ColumnField>(["riskFlags", "needsSignoff", "signoffNote"]);

function plain(value: unknown): RecordChange["from"] {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return (
      value
        .map((v) => (typeof v === "object" ? `${v.name} (${INTEREST_LABELS[v.interest as "hot" | "warm"]})` : v))
        .join("; ") || "None"
    );
  }
  return value as string | number;
}

/** Sets each brief to what front sales said, never moving one backwards. */
export async function syncForms(
  tx: Db,
  projectId: string,
  decided: Partial<Record<BriefType, SalesFormState>>,
) {
  const today = dateIn(businessTimeZone(), new Date());
  const described: string[] = [];
  const changes: RecordChange[] = [];
  for (const type of SALES_FORM_TYPES) {
    const state = decided[type];
    if (!state) continue;
    const [row] = await tx
      .select()
      .from(briefs)
      .where(and(eq(briefs.projectId, projectId), eq(briefs.type, type)))
      .for("update");
    const untouched = !row || row.status === "not_sent" || row.status === "not_needed";
    const target: BriefStatus =
      state === "not_sent" ? "not_needed" : state === "received" ? "submitted" : "sent";
    // Sent never overwrites a form that has come back, and not-sent never undoes progress.
    const move =
      state === "received"
        ? !row || !["submitted", "accepted"].includes(row.status)
        : state === "sent"
          ? untouched
          : untouched && row?.status !== "not_needed";
    if (!move) continue;
    if (row && row.status === target) continue;
    if (row) {
      await tx
        .update(briefs)
        .set({
          status: target,
          sentOn: target === "sent" || target === "submitted" ? (row.sentOn ?? today) : row.sentOn,
          submittedOn: target === "submitted" ? (row.submittedOn ?? today) : row.submittedOn,
          updatedAt: new Date(),
        })
        .where(eq(briefs.id, row.id));
    } else {
      await tx.insert(briefs).values({
        projectId,
        type,
        status: target,
        sentOn: target === "sent" || target === "submitted" ? today : null,
        submittedOn: target === "submitted" ? today : null,
      });
    }
    described.push(`${BRIEF_TYPE_LABELS[type]} form: ${SALES_FORM_STATE_LABELS[state]}`);
    changes.push({
      entity: "handoff",
      entityId: projectId,
      field: `form_${type}`,
      from: salesStateOf(row?.status) ? SALES_FORM_STATE_LABELS[salesStateOf(row?.status)!] : null,
      to: SALES_FORM_STATE_LABELS[state],
    });
  }
  return { described, changes };
}

/** The free text sales types in, which must never carry a password or an ID number. */
const SCREENED = ["extrasGiven", "signoffNote", "contactHours", "language", "deliverablesPromised"] as const;

function refuseSecrets(values: Partial<Record<(typeof SCREENED)[number], unknown>> & { addons?: { name: string }[] | null }) {
  const lines = [
    ...SCREENED.flatMap((key) => [values[key]].flat().filter((v): v is string => typeof v === "string")),
    ...(values.addons ?? []).map((a) => a.name),
  ];
  for (const line of lines) {
    if (holdsSecret(line)) {
      throw new AppError(400, `"${line.slice(0, 40)}" reads like a password or ID number. Take it out of the handoff`);
    }
  }
}

export async function saveHandoff(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const { forms: decidedForms, ...values } = parse(handoffUpdate, input);
  refuseSecrets(values);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const [current] = await tx
      .select()
      .from(handoffs)
      .where(eq(handoffs.projectId, id))
      .for("update");

    const fields = (Object.keys(FIELD_LABELS) as ColumnField[]).filter(
      (field) =>
        values[field] !== undefined && !isDeepStrictEqual(values[field], current?.[field] ?? null),
    );
    const changes: RecordChange[] = fields.map((field) => ({
      entity: "handoff",
      entityId: id,
      field,
      from: INTERNAL_FIELDS.has(field) ? null : plain(current?.[field]),
      to: INTERNAL_FIELDS.has(field) ? "updated" : plain(values[field]),
    }));
    const synced = decidedForms ? await syncForms(tx, id, decidedForms) : { described: [], changes: [] };
    if (changes.length === 0 && synced.changes.length === 0) return getHandoff(tx, id);

    // A changed handoff has to be accepted again.
    const reopened = current?.status === "confirmed";
    // Promises cleared for a voice agent have to be cleared again, but only when the
    // promises themselves changed: a new date leaves the decision standing.
    const promisesChanged = fields.includes("promises");
    const reset = {
      ...(reopened && { status: "draft" as const, confirmedById: null, confirmedAt: null }),
      ...(promisesChanged && { spokenPromises: null, promisesReviewedAt: null }),
    };
    await tx
      .insert(handoffs)
      .values({ ...values, projectId: id })
      .onConflictDoUpdate({
        target: handoffs.projectId,
        set: { ...values, ...reset, updatedAt: new Date() },
      });
    const described = [
      ...fields.map((field) => {
        const label = FIELD_LABELS[field];
        if (INTERNAL_FIELDS.has(field)) return `${label} updated`;
        const change = changes.find((c) => c.field === field)!;
        return `${label} changed from ${change.from ?? "none"} to ${change.to ?? "none"}`;
      }),
      ...synced.described,
    ].join("; ");
    await recordChange(
      tx,
      actor,
      id,
      `Handoff: ${described}${reopened ? ". It needs accepting again" : ""}`,
      [...changes, ...synced.changes],
    );
    return getHandoff(tx, id);
  });
}

export async function teamOf(db: Db, projectId: string) {
  const [row] = await db
    .select({ pmId: projects.pmId, amId: projects.amId, title: projects.bookTitle })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row;
}

/** Front sales hands the sale over. The PM and AM are told. */
export async function submitHandoff(db: Db, actor: StaffDto, projectId: string) {
  return db.transaction(async (tx) => {
    const handoff = await getHandoff(tx, projectId);
    if (handoff.missing.length > 0) {
      throw new AppError(400, `Cannot submit yet. Missing: ${handoff.missing.join(", ")}`);
    }
    if (handoff.status === "submitted" || handoff.status === "confirmed") return handoff;
    const now = new Date();
    await tx
      .insert(handoffs)
      .values({ projectId: handoff.projectId, status: "submitted", submittedById: actor.id, submittedAt: now })
      .onConflictDoUpdate({
        target: handoffs.projectId,
        set: { status: "submitted", submittedById: actor.id, submittedAt: now, returnedReason: null, updatedAt: now },
      });
    await recordChange(tx, actor, handoff.projectId, "Handoff submitted for the PM");
    // A clean handoff needs no decision: nothing beyond the plan, no risk, no sign-off asked for.
    const d = handoff.details;
    const clean =
      handoff.checks.length === 0 &&
      !d?.needsSignoff &&
      Array.isArray(d?.riskFlags) &&
      d.riskFlags.length === 0;
    if (clean) return acceptHandoff(tx, actor, handoff.projectId, { openItems: [], auto: true });
    const team = await teamOf(tx, handoff.projectId);
    for (const recipientId of new Set([team.pmId, team.amId].filter((v): v is string => !!v))) {
      if (recipientId === actor.id) continue;
      await notify(tx, {
        recipientId,
        actorId: actor.id,
        kind: "pm_handoff",
        title: `Handoff ready: ${team.title}`,
        body: `${actor.name} submitted the sales handoff.`,
        href: `/projects/${handoff.projectId}/handoff`,
        entityType: "project",
        entityId: handoff.projectId,
        dedupeKey: `handoff-submitted-${handoff.projectId}-${now.getTime()}`,
      });
    }
    return getHandoff(tx, handoff.projectId);
  });
}

export async function requireAcceptor(tx: Db, actor: StaffDto, projectId: string, doing: string) {
  const team = await teamOf(tx, projectId);
  if (!canReview(actor, team.pmId) && !(await answersForClient(tx, actor, projectId))) {
    throw new AppError(403, `Only the project's PM or AM, or an admin, can ${doing}`);
  }
  return team;
}

/** The PM sends it back to sales with what needs fixing. */
export async function returnHandoff(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const { reason } = parse(handoffReturn, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const team = await requireAcceptor(tx, actor, id, "send a handoff back");
    const [current] = await tx.select().from(handoffs).where(eq(handoffs.projectId, id)).for("update");
    if (!current) throw new AppError(409, "There is no handoff to send back yet");
    await tx
      .update(handoffs)
      .set({ status: "returned", returnedReason: reason, confirmedById: null, confirmedAt: null, updatedAt: new Date() })
      .where(eq(handoffs.projectId, id));
    await recordChange(tx, actor, id, `Handoff sent back: ${reason}`);
    if (current.submittedById && current.submittedById !== actor.id) {
      await notify(tx, {
        recipientId: current.submittedById,
        actorId: actor.id,
        kind: "pm_handoff",
        title: `Handoff sent back: ${team.title}`,
        body: reason,
        href: `/projects/${id}/handoff`,
        entityType: "project",
        entityId: id,
        dedupeKey: `handoff-returned-${id}-${Date.now()}`,
      });
    }
    return getHandoff(tx, id);
  });
}

const DELIVERABLE_NOTE = "Promised in the sales handoff, not part of the plan:";

/**
 * Puts what sales promised beyond the plan on the list of promises the PM clears, so a voice agent
 * can repeat it once the PM says it may. Nothing is cleared here: it only becomes a line to decide.
 */
export async function offerPromisesForClearing(tx: Db, projectId: string, lines: string[]) {
  if (lines.length === 0) return;
  const [row] = await tx.select({ promises: handoffs.promises }).from(handoffs).where(eq(handoffs.projectId, projectId)).for("update");
  const have = row?.promises ?? [];
  const add = [...new Set(lines)].filter((line) => !have.some((p) => p.trim().toLowerCase() === line.trim().toLowerCase()));
  if (add.length === 0) return;
  await tx
    .insert(handoffs)
    .values({ projectId, promises: [...have, ...add] })
    .onConflictDoUpdate({ target: handoffs.projectId, set: { promises: [...have, ...add], updatedAt: new Date() } });
}

/** The PM or AM accepts a handoff. */
export async function confirmHandoff(db: Db, actor: StaffDto, projectId: string, input: unknown = {}) {
  const { openItems = [] } = parse(handoffAccept, input ?? {});
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    await requireAcceptor(tx, actor, id, "accept a handoff");
    return acceptHandoff(tx, actor, id, { openItems, auto: false });
  });
}

/**
 * Accepting writes the facts to where the board, the call prep and June read them. A clean handoff
 * is accepted by the system when it is submitted ("auto"), and the PM is told rather than asked.
 */
async function acceptHandoff(
  tx: Db,
  actor: StaffDto,
  id: string,
  { openItems, auto }: { openItems: string[]; auto: boolean },
) {
  {
    const team = await teamOf(tx, id);
    const handoff = await getHandoff(tx, id);
    if (handoff.missing.length > 0) {
      throw new AppError(400, `Cannot confirm yet. Missing: ${handoff.missing.join(", ")}`);
    }
    if (handoff.status === "confirmed") return handoff;
    const now = new Date();
    const confirmedById = auto ? null : actor.id;
    await tx
      .insert(handoffs)
      .values({
        projectId: id,
        status: "confirmed",
        confirmedById,
        confirmedAt: now,
        openItems: openItems.length > 0 ? openItems : null,
      })
      .onConflictDoUpdate({
        target: handoffs.projectId,
        set: {
          status: "confirmed",
          confirmedById,
          confirmedAt: now,
          returnedReason: null,
          openItems: openItems.length > 0 ? openItems : null,
          updatedAt: now,
        },
      });

    // A project from the ERP is left alone by the AI until now. A switch that
    // somebody has set since it arrived is theirs, and stays.
    await tx.delete(aiHandsOff).where(
      and(
        eq(aiHandsOff.projectId, id),
        sql`${aiHandsOff.setAt} = (select ${projects.createdAt} from ${projects} where ${projects.id} = ${id})`,
        sql`exists (select 1 from ${erpLinks} where ${erpLinks.kind} = 'project' and ${erpLinks.projectId} = ${id})`,
      ),
    );

    const d = handoff.details;
    // 1. The target date the whole project works to.
    if (d?.targetDate && d.dateFlexibility !== "none") {
      const reason =
        d.dateFlexibility === "fixed" ? "Fixed date" : d.dateFlexibility === "prefer" ? "Preferred date" : "Flexible date";
      await tx
        .update(projects)
        .set({ clientTargetDate: d.targetDate, clientTargetReason: d.dateFlexibility ? reason : "Target date", updatedAt: now })
        .where(eq(projects.id, id));
    }
    // 2. What sales learned, so no call asks it again.
    const known = new Set(
      (await tx.select({ text: discoveryNotes.text }).from(discoveryNotes).where(eq(discoveryNotes.projectId, id))).map((n) => n.text),
    );
    const notes: { kind: "answer" | "interest"; topic: "success" | "other"; text: string }[] = [];
    for (const addon of d?.addons ?? []) {
      notes.push({ kind: "interest", topic: "other", text: `${INTEREST_LABELS[addon.interest]} interest in ${addon.name}` });
    }
    for (const note of notes) {
      if (known.has(note.text) || screenText(note.text).length > 0) continue;
      await tx.insert(discoveryNotes).values({ ...note, projectId: id, recordedById: actor.id });
    }
    // 3. The review card is done, and sales' promises beyond the plan become PM cards.
    await tx
      .update(tasks)
      .set({ stage: "completed", updatedAt: now })
      .where(
        and(
          eq(tasks.projectId, id),
          inArray(tasks.stage, ["onboarded", "todo", "in_progress", "review", "revisions"]),
          eq(tasks.title, handoffReviewTitle(team.title)),
        ),
      );
    const owner = team.pmId ?? team.amId ?? actor.id;
    const planLines = new Set(
      (await tx.select({ inclusions: projectPlans.inclusions }).from(projectPlans).where(and(eq(projectPlans.projectId, id), ne(projectPlans.status, "cancelled"))))
        .flatMap((p) => p.inclusions)
        .map((l) => l.trim().toLowerCase()),
    );
    const extras = (d?.deliverablesPromised ?? []).filter((x) => !planLines.has(x.trim().toLowerCase()));
    const existing = new Set(
      (await tx.select({ title: tasks.title }).from(tasks).where(eq(tasks.projectId, id))).map((t) => t.title),
    );
    await offerPromisesForClearing(tx, id, extras);
    for (const extra of extras) {
      const title = `Promised at sale: ${extra}`;
      if (existing.has(title)) continue;
      await tx.insert(tasks).values({
        projectId: id, title, assigneeId: owner,
        ...promisedCard({
          intro: `${DELIVERABLE_NOTE} ${extra}`,
          targetDate: d?.targetDate ? formatDate(d.targetDate) : null,
          flexibility: d?.dateFlexibility ? DATE_FLEXIBILITY_LABELS[d.dateFlexibility].toLowerCase() : null,
          extrasGiven: d?.extrasGiven,
        }),
        // What sales promised is for us alone: the ERP is never sent it.
        priority: "medium", estimatedHours: 0.5, createdById: actor.id, internal: true,
      });
    }
    if (d?.needsSignoff) {
      const title = `PM sign-off before the client hears it: ${team.title}`;
      if (!existing.has(title)) {
        await tx.insert(tasks).values({
          projectId: id, title, description: d.signoffNote ?? "Sales asked for PM sign-off.", assigneeId: owner,
          priority: "high", estimatedHours: 0.5, createdById: actor.id, internal: true,
        });
      }
    }
    await recordChange(
      tx, actor, id,
      auto
        ? "Handoff accepted automatically: nothing in it needed a decision"
        : openItems.length > 0
          ? `Handoff accepted, with open items: ${openItems.join("; ")}`
          : "Handoff accepted",
    );
    if (auto) {
      // Nobody was asked, so the PM and AM are told what was accepted.
      for (const recipientId of new Set([team.pmId, team.amId].filter((v): v is string => !!v))) {
        if (recipientId === actor.id) continue;
        await notify(tx, {
          recipientId, actorId: actor.id, kind: "pm_handoff",
          title: `New handoff accepted automatically: ${team.title}`,
          body: `${actor.name} submitted it and nothing needed a decision.`,
          href: `/projects/${id}/handoff`, entityType: "project", entityId: id,
          dedupeKey: `handoff-auto-${id}-${now.getTime()}`,
        });
      }
    } else if (handoff.submittedAt) {
      const [row] = await tx.select({ by: handoffs.submittedById }).from(handoffs).where(eq(handoffs.projectId, id));
      if (row?.by && row.by !== actor.id) {
        await notify(tx, {
          recipientId: row.by, actorId: actor.id, kind: "pm_handoff",
          title: `Handoff accepted: ${team.title}`, href: `/projects/${id}/handoff`,
          entityType: "project", entityId: id, dedupeKey: `handoff-accepted-${id}-${now.getTime()}`,
        });
      }
    }
    return getHandoff(tx, id);
  }
}

/** Which sale promises a voice agent may repeat. Only the project's PM or an admin decides. */
export async function approveSpokenPromises(
  db: Db,
  actor: StaffDto,
  projectId: string,
  input: unknown,
) {
  const { promises } = parse(spokenPromisesApproval, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const [{ pmId }] = await tx
      .select({ pmId: projects.pmId })
      .from(projects)
      .where(eq(projects.id, id));
    if (!canReview(actor, pmId)) {
      throw new AppError(403, "Only the project's PM or an admin can clear promises");
    }
    const [current] = await tx
      .select()
      .from(handoffs)
      .where(eq(handoffs.projectId, id))
      .for("update");
    const recorded = current?.promises ?? [];
    for (const promise of promises) {
      if (!recorded.includes(promise)) {
        throw new AppError(409, "The promises have changed. Reload and check them again");
      }
      const reasons = screenText(promise);
      if (reasons.length > 0) {
        const found = reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ");
        throw new AppError(400, `"${promise}" cannot be cleared: it reads like ${found}`);
      }
    }
    const next = recorded.filter((p) => promises.includes(p));
    const before = recorded.filter((p) => current?.spokenPromises?.includes(p));
    const decided = current?.promisesReviewedAt != null || recorded.length === 0;
    if (isDeepStrictEqual(next, before) && decided) return getHandoff(tx, id);

    // Saving decides every promise: those not ticked are not to be repeated.
    await tx
      .update(handoffs)
      .set({ spokenPromises: next.length > 0 ? next : null, promisesReviewedAt: new Date() })
      .where(eq(handoffs.projectId, id));
    await recordChange(
      tx,
      actor,
      id,
      next.length > 0
        ? `Promises a voice agent may repeat: ${next.join("; ")}`
        : "No promises may be repeated by a voice agent",
    );
    return getHandoff(tx, id);
  });
}
