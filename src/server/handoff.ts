// The front sales handoff: all eleven SOP fields gathered into one view, with what
// is still missing. Staff only.
import { isDeepStrictEqual } from "node:util";

import { and, asc, eq, ne } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  briefs,
  clients,
  handoffs,
  projectPlans,
  projects,
  type RecordChange,
  staffUsers,
  tasks,
} from "../db/schema";
import { formatDateTime } from "../lib/dates";
import type { StaffDto } from "../lib/domain";
import { HANDOFF_FIELDS, type HandoffFieldKey } from "../lib/handoff";
import { BRIEF_STATUS_LABELS, MANUSCRIPT_STATUS_LABELS } from "../lib/intake";
import type { HandoffDto } from "../lib/intake-types";
import { SCREEN_REASON_LABELS, screenText } from "../lib/screen";
import { AppError } from "./errors";
import { handoffUpdate, spokenPromisesApproval } from "./intake-validation";
import { canReview } from "../lib/client-task";
import { businessTimeZone } from "./time-zone";
import { recordChange, requireProject } from "./timeline";
import { parse } from "./validation";

/** The cover form's answer on a book with no cover brief and no cover work. */
export const NO_COVER = "Not part of this package";

/** An empty list means "none", which is an answer. Null means nobody has said. */
const listValue = (items: string[] | null | undefined) =>
  items ? items.join("; ") || "None" : null;

function toDetails(row: typeof handoffs.$inferSelect): NonNullable<HandoffDto["details"]> {
  return {
    manuscriptStatus: row.manuscriptStatus,
    manuscriptWordCount: row.manuscriptWordCount,
    manuscriptNotes: row.manuscriptNotes,
    clientExpectations: row.clientExpectations,
    promises: row.promises,
    futureRequirements: row.futureRequirements,
    welcomeCallAt: row.welcomeCallAt?.toISOString() ?? null,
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
  // A finished plan was still bought. Only a cancelled one was not.
  const purchases = await db
    .select({ name: projectPlans.name })
    .from(projectPlans)
    .where(and(eq(projectPlans.projectId, id), ne(projectPlans.status, "cancelled")))
    .orderBy(asc(projectPlans.createdAt));
  const [coverBrief] = await db
    .select({ status: briefs.status })
    .from(briefs)
    .where(and(eq(briefs.projectId, id), eq(briefs.type, "cover_design")));
  // A book bought without a cover has no cover form to wait for (as readiness says).
  const [coverWork] = coverBrief
    ? []
    : await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.projectId, id), eq(tasks.clientType, "cover"), ne(tasks.stage, "cancelled")))
        .limit(1);

  const words = handoff?.manuscriptWordCount;
  const values: Record<HandoffFieldKey, string | null> = {
    clientName: client.name,
    bookTitle: project.bookTitle,
    genre: project.genre,
    packagePurchased: purchases.map((p) => p.name).join("; ") || project.package,
    manuscriptStatus: handoff?.manuscriptStatus
      ? MANUSCRIPT_STATUS_LABELS[handoff.manuscriptStatus] +
        (words === null || words === undefined ? "" : `, ${words} words`)
      : null,
    coverForm: coverBrief
      ? coverBrief.status !== "not_sent"
        ? BRIEF_STATUS_LABELS[coverBrief.status]
        : null
      : coverWork
        ? null
        : NO_COVER,
    clientExpectations: handoff?.clientExpectations ?? null,
    promisesMade: listValue(handoff?.promises),
    preferredCommunication: client.preferredChannel,
    welcomeCallTime: handoff?.welcomeCallAt
      ? formatDateTime(handoff.welcomeCallAt.toISOString(), businessTimeZone())
      : null,
    futureRequirements: listValue(handoff?.futureRequirements),
  };
  const fields = HANDOFF_FIELDS.map(({ key, label }) => ({ key, label, value: values[key] }));

  return {
    projectId: id,
    status: handoff?.status ?? "draft",
    confirmedBy: found?.confirmedBy ?? null,
    confirmedAt: handoff?.confirmedAt?.toISOString() ?? null,
    details: handoff && toDetails(handoff),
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
  welcomeCallAt: "Welcome call time",
} as const;

function plain(value: unknown): RecordChange["from"] {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join("; ") || "None";
  return value as string | number;
}

export async function saveHandoff(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(handoffUpdate, input);
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const [current] = await tx
      .select()
      .from(handoffs)
      .where(eq(handoffs.projectId, id))
      .for("update");

    const changes: RecordChange[] = (Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[])
      .filter(
        (field) =>
          values[field] !== undefined &&
          !isDeepStrictEqual(values[field], current?.[field] ?? null),
      )
      .map((field) => ({
        entity: "handoff",
        entityId: id,
        field,
        from: plain(current?.[field]),
        to: plain(values[field]),
      }));
    if (changes.length === 0) return getHandoff(tx, id);

    // A changed handoff has to be confirmed again.
    const reopened = current?.status === "confirmed";
    // Promises cleared for a voice agent have to be cleared again, but only when the
    // promises themselves changed: a new call time leaves the decision standing.
    const promisesChanged = changes.some((c) => c.field === "promises");
    const reset = {
      status: "draft" as const,
      confirmedById: null,
      confirmedAt: null,
      ...(promisesChanged && { spokenPromises: null, promisesReviewedAt: null }),
    };
    await tx
      .insert(handoffs)
      .values({ ...values, projectId: id })
      .onConflictDoUpdate({
        target: handoffs.projectId,
        set: { ...values, ...reset, updatedAt: new Date() },
      });
    const described = changes
      .map((c) => {
        const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
        return `${label} changed from ${c.from ?? "none"} to ${c.to ?? "none"}`;
      })
      .join("; ");
    await recordChange(
      tx,
      actor,
      id,
      `Handoff: ${described}${reopened ? ". It needs confirming again" : ""}`,
      changes,
    );
    return getHandoff(tx, id);
  });
}

export async function confirmHandoff(db: Db, actor: StaffDto, projectId: string) {
  return db.transaction(async (tx) => {
    const handoff = await getHandoff(tx, projectId);
    if (handoff.missing.length > 0) {
      throw new AppError(400, `Cannot confirm yet. Missing: ${handoff.missing.join(", ")}`);
    }
    if (handoff.status === "confirmed") return handoff;
    const confirmed = {
      status: "confirmed" as const,
      confirmedById: actor.id,
      confirmedAt: new Date(),
    };
    await tx
      .insert(handoffs)
      .values({ ...confirmed, projectId: handoff.projectId })
      .onConflictDoUpdate({
        target: handoffs.projectId,
        set: { ...confirmed, updatedAt: new Date() },
      });
    await recordChange(tx, actor, handoff.projectId, "Handoff confirmed");
    return getHandoff(tx, handoff.projectId);
  });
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
