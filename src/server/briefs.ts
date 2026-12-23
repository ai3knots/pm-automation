// Which briefs were sent, what came back, and the answers. Answers are never copied
// to the timeline, so client-supplied content can still be removed later.
import { isDeepStrictEqual } from "node:util";

import { and, asc, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { briefs } from "../db/schema";
import { isAnswered } from "../lib/brief-fields";
import { dateIn } from "../lib/dates";
import type { StaffDto } from "../lib/domain";
import { BRIEF_STATUS_LABELS, BRIEF_TYPES, BRIEF_TYPE_LABELS, type BriefType } from "../lib/intake";
import type { BriefDto } from "../lib/intake-types";
import { BRIEF_ANSWERS, requiredAnswers } from "./brief-schemas";
import { syncCardBriefs } from "./card-brief";
import { AppError } from "./errors";
import { briefSave } from "./intake-validation";
import { cameBack, onFormReceived, stopChasingForms } from "./form-received";
import { businessTimeZone } from "./time-zone";
import { recordChange, requireProject } from "./timeline";
import { parse } from "./validation";

function toDto(row: typeof briefs.$inferSelect): BriefDto {
  const { type, status, sentOn, submittedOn, answers } = row;
  return { type, status, sentOn, submittedOn, answers };
}

export async function listBriefs(db: Db, projectId: string) {
  const id = await requireProject(db, projectId);
  const rows = await db.select().from(briefs).where(eq(briefs.projectId, id)).orderBy(asc(briefs.type));
  return rows.map(toDto);
}

function parseType(type: string): BriefType {
  if (!(BRIEF_TYPES as readonly string[]).includes(type)) throw new AppError(404, "Unknown brief");
  return type as BriefType;
}

/** Creates the project's brief of this type, or updates it. */
export async function saveBrief(
  db: Db,
  actor: StaffDto,
  projectId: string,
  briefName: string,
  input: unknown,
) {
  const type = parseType(briefName);
  const values = parse(briefSave, input);
  const answers =
    values.answers === undefined ? undefined : parse(BRIEF_ANSWERS[type], values.answers);
  const today = dateIn(businessTimeZone(), new Date());
  if ([values.sentOn, values.submittedOn].some((date) => date && date > today)) {
    throw new AppError(400, "A brief date cannot be in the future");
  }

  let backWithUs = false;
  const saved = await db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const [current] = await tx
      .select()
      .from(briefs)
      .where(and(eq(briefs.projectId, id), eq(briefs.type, type)))
      .for("update");

    const status = values.status ?? current?.status ?? "not_sent";
    const keep = <T>(given: T | undefined, existing: T) => (given !== undefined ? given : existing);
    let sentOn = keep(values.sentOn, current?.sentOn ?? null);
    let submittedOn = keep(values.submittedOn, current?.submittedOn ?? null);
    // Dated only at the moment of the step itself, never guessed afterwards.
    if (status !== current?.status && status === "sent") sentOn ??= today;
    if (status !== current?.status && status === "submitted") submittedOn ??= today;

    const nextAnswers = keep<Record<string, unknown> | null>(answers, current?.answers ?? null);
    if (status === "accepted") {
      const missing = requiredAnswers(type).filter((f) => !isAnswered(f, nextAnswers?.[f.key]));
      if (missing.length > 0) {
        const names = missing.map((f) => f.label).join("; ");
        throw new AppError(400, `Cannot accept yet. Missing: ${names}`);
      }
    }

    const next = { status, sentOn, submittedOn, answers: nextAnswers };
    const changed: string[] = [];
    if (current) {
      if (status !== current.status) {
        changed.push(
          `status changed from ${BRIEF_STATUS_LABELS[current.status]} to ${BRIEF_STATUS_LABELS[status]}`,
        );
      }
      if (sentOn !== current.sentOn) changed.push("sent date updated");
      if (submittedOn !== current.submittedOn) changed.push("submitted date updated");
      if (!isDeepStrictEqual(nextAnswers, current.answers)) changed.push("answers updated");
      if (changed.length === 0) return toDto(current);
    } else {
      changed.push(`added: ${BRIEF_STATUS_LABELS[status]}`);
    }

    const [row] = await tx
      .insert(briefs)
      .values({ ...next, projectId: id, type })
      .onConflictDoUpdate({
        target: [briefs.projectId, briefs.type],
        set: { ...next, updatedAt: new Date() },
      })
      .returning();
    await recordChange(tx, actor, id, `${BRIEF_TYPE_LABELS[type]}: ${changed.join("; ")}`);
    backWithUs = cameBack(current?.status, status);
    return toDto(row);
  });
  // The cards that draw on these answers carry them in their descriptions.
  await syncCardBriefs(db, projectId, type);
  if (backWithUs) await onFormReceived(db, projectId, type);
  await stopChasingForms(db, projectId);
  return saved;
}
