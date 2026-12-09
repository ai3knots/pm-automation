// What a client bought. Prices are for staff only, never part of project status.
import { and, asc, eq, ne } from "drizzle-orm";

import type { Db } from "../db/client";
import { briefs, projectPlans, projects, type RecordChange } from "../db/schema";
import { PLAN_CATALOG } from "../lib/catalog";
import { formatDate } from "../lib/dates";
import { REVISION_POLICY_LABELS, type StaffDto } from "../lib/domain";
import type { PackagePlanDto, PlanDto } from "../lib/intake-types";
import { formatMoney as money } from "../lib/money";
import { AppError } from "./errors";
import { pitchBlocks } from "./health";
import { planAdd, planUpdate } from "./intake-validation";
import { createPlanWork } from "./plan-work";
import { revisionRule } from "./revisions";
import { diff, recordChange, requireProject } from "./timeline";
import { parse, parseId } from "./validation";

type Row = typeof projectPlans.$inferSelect;

function toDto(row: Row): PlanDto {
  const { projectId, createdAt, updatedAt, ...plan } = row;
  void [projectId, createdAt, updatedAt];
  return plan;
}

export async function listPlans(db: Db, projectId: string) {
  const id = await requireProject(db, projectId);
  const rows = await db
    .select()
    .from(projectPlans)
    .where(eq(projectPlans.projectId, id))
    .orderBy(asc(projectPlans.createdAt), asc(projectPlans.id));
  return rows.map(toDto);
}

/** Current purchases as a client may hear about them: copied field by field, no prices. */
export async function listPackagePlans(db: Db, projectId: string): Promise<PackagePlanDto[]> {
  return (await listPlans(db, projectId))
    .filter((p) => p.status !== "cancelled")
    .map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      revisionPolicy: p.revisionPolicy,
      revisionRounds: p.revisionRounds,
      inclusions: p.inclusions,
      platforms: p.platforms,
      platformCount: p.platformCount,
      startsOn: p.startsOn,
      endsOn: p.endsOn,
    }));
}

/** The same day some months later, or the month's last day if it is shorter. */
export function addMonths(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/** `standardWork: false` records a purchase without starting the plan's client work, for data that arrives with its own. */
export async function addPlan(
  db: Db,
  actor: StaffDto,
  projectId: string,
  input: unknown,
  { standardWork = true }: { standardWork?: boolean } = {},
) {
  const values = parse(planAdd, input);
  const plan = PLAN_CATALOG[values.planCode];
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    let agreedPriceCents = values.agreedPriceCents ?? null;

    // Not a hard stop: a purchase that has happened still has to be recorded.
    const [{ clientId }] = await tx
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(eq(projects.id, id));
    const onHold = (await pitchBlocks(tx, clientId)).length > 0;
    if (onHold && !values.blockedReason) {
      throw new AppError(
        409,
        "Do not offer this client extra services while their relationship needs attention. To record a purchase anyway, say why",
      );
    }

    if (values.includedWithId) {
      const [parent] = await tx
        .select()
        .from(projectPlans)
        .where(eq(projectPlans.id, values.includedWithId))
        .for("update");
      if (parent?.projectId !== id || parent.status !== "active") {
        throw new AppError(400, "That plan is not an active purchase on this project");
      }
      if (!PLAN_CATALOG[parent.planCode].complimentaryPlans.includes(plan.code)) {
        throw new AppError(400, `${parent.name} does not include ${plan.name}`);
      }
      if (values.agreedPriceCents) throw new AppError(400, "An included plan has no charge");
      agreedPriceCents = 0;
    }

    const startsOn = values.startsOn ?? null;
    const [row] = await tx
      .insert(projectPlans)
      .values({
        projectId: id,
        planCode: plan.code,
        name: plan.name,
        category: plan.category,
        listPriceMinCents: plan.listPrice.minCents,
        listPriceMaxCents: plan.listPrice.maxCents,
        agreedPriceCents,
        revisionPolicy: plan.revisionPolicy,
        revisionRounds: plan.revisionRounds,
        inclusions: [...plan.inclusions],
        platforms: plan.platforms && [...plan.platforms],
        platformCount: plan.platformCount,
        startsOn,
        endsOn: startsOn && plan.durationMonths ? addMonths(startsOn, plan.durationMonths) : null,
        includedWithId: values.includedWithId,
      })
      .returning();

    // So that every brief this plan calls for is tracked from the start.
    if (plan.suggestedBriefs.length > 0) {
      await tx
        .insert(briefs)
        .values(plan.suggestedBriefs.map((type) => ({ projectId: id, type })))
        .onConflictDoNothing();
    }
    await recordChange(
      tx,
      actor,
      id,
      `Plan added: ${plan.name}; agreed price ${money(agreedPriceCents)}` +
        (onHold ? `. Recorded while offering services was on hold: ${values.blockedReason}` : ""),
    );
    if (standardWork) await createPlanWork(tx, actor, id, row);
    return toDto(row);
  });
}

const FIELD_LABELS = {
  agreedPriceCents: "Agreed price",
  startsOn: "Start date",
  endsOn: "End date",
  revisionPolicy: "Revision rule",
  revisionRounds: "Revision rounds",
  status: "Status",
} as const;

function describe(changes: RecordChange[]) {
  const format = (field: string, value: RecordChange["from"]) => {
    if (field === "agreedPriceCents") return money(value as number | null);
    if (value === null) return "none";
    if (field === "revisionPolicy") return REVISION_POLICY_LABELS[value as "unlimited" | "limited"];
    if (field === "startsOn" || field === "endsOn") return formatDate(String(value));
    return String(value);
  };
  return changes
    .map((c) => {
      const label = FIELD_LABELS[c.field as keyof typeof FIELD_LABELS];
      return `${label} changed from ${format(c.field, c.from)} to ${format(c.field, c.to)}`;
    })
    .join("; ");
}

export async function updatePlan(db: Db, actor: StaffDto, id: string, input: unknown) {
  const values = parse(planUpdate, input);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(projectPlans)
      .where(eq(projectPlans.id, parseId(id)))
      .for("update");
    if (!current) throw new AppError(404, "Purchase not found");

    if (current.includedWithId && values.agreedPriceCents) {
      throw new AppError(400, "An included plan has no charge");
    }
    if (values.status === "cancelled") {
      const [included] = await tx
        .select({ name: projectPlans.name })
        .from(projectPlans)
        .where(
          and(eq(projectPlans.includedWithId, current.id), ne(projectPlans.status, "cancelled")),
        );
      if (included) throw new AppError(409, `First cancel ${included.name}, included with this plan`);
    } else if (values.status && current.status === "cancelled" && current.includedWithId) {
      const [parent] = await tx
        .select({ name: projectPlans.name, status: projectPlans.status })
        .from(projectPlans)
        .where(eq(projectPlans.id, current.includedWithId));
      if (parent.status === "cancelled") {
        throw new AppError(409, `First reactivate ${parent.name}, which includes this plan`);
      }
    }

    const next: Partial<Row> = { ...values, ...revisionRule(current, values) };
    const { durationMonths } = PLAN_CATALOG[current.planCode];
    if (values.startsOn !== undefined && values.endsOn === undefined && durationMonths) {
      next.endsOn = values.startsOn ? addMonths(values.startsOn, durationMonths) : null;
    }
    const startsOn = next.startsOn !== undefined ? next.startsOn : current.startsOn;
    const endsOn = next.endsOn !== undefined ? next.endsOn : current.endsOn;
    if (startsOn && endsOn && endsOn < startsOn) {
      throw new AppError(400, "The end date is before the start date");
    }

    const fields = Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[];
    const changes = diff("plan", current.id, current, next, fields);
    if (changes.length === 0) return toDto(current);

    const [row] = await tx
      .update(projectPlans)
      .set(next)
      .where(eq(projectPlans.id, current.id))
      .returning();
    await recordChange(
      tx,
      actor,
      current.projectId,
      `${current.name}: ${describe(changes)}`,
      changes,
    );
    return toDto(row);
  });
}
