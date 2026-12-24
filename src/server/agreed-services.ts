// What was agreed with the client for one book: read by the cards, the forms, the agent, June and
// the emails, and changed only by a person. See src/lib/agreed-services.ts for how it is worked out.
import { and, asc, desc, eq, isNull, ne, notInArray } from "drizzle-orm";

import type { Db } from "../db/client";
import { agreedServices, briefs, handoffs, projectPlans, projects, staffUsers, tasks } from "../db/schema";
import {
  type AgreedList,
  type AgreedServicesDto,
  agreedList,
  differencesFor,
  FORM_SERVICES,
  itemKey,
  keyLabel,
  type ListedPlan,
  NO_DIFFERENCES,
  planKeys,
  type Service,
  SERVICE_LABELS,
  serviceKey,
  SERVICES,
} from "../lib/agreed-services";
import { PLAN_CATALOG } from "../lib/catalog";
import { canReview } from "../lib/client-task";
import { CLIENT_WORK_TYPE_LABELS, type StaffDto } from "../lib/domain";
import { BRIEF_TYPES } from "../lib/intake";
import { holdsSecret, SCREEN_REASON_LABELS, screenText } from "../lib/screen";
import { CLOSED_STAGES, TASK_STAGE_LABELS } from "../lib/task-board";
import { saveBrief } from "./briefs";
import { syncCardBriefs } from "./card-brief";
import { AppError } from "./errors";
import { agreedSave } from "./intake-validation";
import { asAccountManager } from "./plan-work";
import { createTask, updateTask } from "./tasks";
import { recordChange, requireProject } from "./timeline";
import { parse } from "./validation";

/** Work nobody has begun, which can be taken off the board without asking. */
const NOT_STARTED = ["onboarded", "todo"] as const;
const isStarted = (stage: string) => !(NOT_STARTED as readonly string[]).includes(stage);

/** The plans and the agreed list of one project. */
export async function readAgreed(db: Db, projectId: string): Promise<{ plans: ListedPlan[]; promised: string[]; list: AgreedList }> {
  const plans = await db
    .select({
      id: projectPlans.id,
      name: projectPlans.name,
      planCode: projectPlans.planCode,
      inclusions: projectPlans.inclusions,
      platforms: projectPlans.platforms,
      platformCount: projectPlans.platformCount,
    })
    .from(projectPlans)
    .where(and(eq(projectPlans.projectId, projectId), ne(projectPlans.status, "cancelled")))
    .orderBy(asc(projectPlans.createdAt), asc(projectPlans.id));
  const [row] = await db.select().from(agreedServices).where(eq(agreedServices.projectId, projectId));
  const [handoff] = await db
    .select({ promised: handoffs.deliverablesPromised })
    .from(handoffs)
    .where(and(eq(handoffs.projectId, projectId), eq(handoffs.status, "confirmed")));
  const promised = handoff?.promised ?? [];
  return { plans, promised, list: agreedList(plans, row ?? NO_DIFFERENCES, promised) };
}

const openCards = (db: Db, projectId: string) =>
  db
    .select({ id: tasks.id, title: tasks.title, type: tasks.clientType, stage: tasks.stage })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt), notInArray(tasks.stage, [...CLOSED_STAGES])))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));

const isService = (type: string | null): type is Service => (SERVICES as readonly string[]).includes(type ?? "");

/** Changes when anything the list is made from does. */
const versionOf = (plans: ListedPlan[], changedAt: Date | undefined, promised: string[]) =>
  [changedAt?.toISOString() ?? "new", ...plans.map((p) => p.id), promised.length].join("|");

export async function getAgreedServices(db: Db, actor: StaffDto, projectId: string): Promise<AgreedServicesDto> {
  const id = await requireProject(db, projectId);
  const { plans, promised, list } = await readAgreed(db, id);
  const [last] = await db
    .select({ by: staffUsers.name, at: agreedServices.updatedAt, reason: agreedServices.reason })
    .from(agreedServices)
    .leftJoin(staffUsers, eq(staffUsers.id, agreedServices.changedById))
    .where(eq(agreedServices.projectId, id));
  const [project] = await db.select({ pmId: projects.pmId }).from(projects).where(eq(projects.id, id));
  const cards = (await openCards(db, id)).flatMap((c) =>
    isService(c.type)
      ? [{ id: c.id, title: c.title, service: c.type, stage: TASK_STAGE_LABELS[c.stage], started: isStarted(c.stage) }]
      : [],
  );
  return {
    ...list,
    planNames: plans.map((p) => p.name),
    cards,
    lastChange: last ? { by: last.by, at: last.at.toISOString(), reason: last.reason } : null,
    version: versionOf(plans, last?.at, promised),
    canEdit: canReview(actor, project.pmId),
  };
}

/** Client work for a service that has none: the plan's own cards, or one with the service's name. */
async function startWork(tx: Db, actor: StaffDto, projectId: string, service: Service, plans: ListedPlan[], pmId: string | null) {
  const cards = await tx
    .select({ id: tasks.id, title: tasks.title, stage: tasks.stage })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.clientType, service), isNull(tasks.archivedAt)))
    .orderBy(desc(tasks.updatedAt));
  if (cards.some((c) => c.stage !== "cancelled")) return;
  if (cards.length > 0) {
    // What was cancelled comes back with its comments and files, for the PM to date again.
    const latest = cards.filter((c, i) => cards.findIndex((x) => x.title === c.title) === i);
    for (const card of latest) {
      await updateTask(tx, asAccountManager(actor), card.id, { stage: "onboarded", startDate: null, dueDate: null });
    }
    return;
  }
  const names = new Set(
    plans.flatMap((p) =>
      p.planCode ? PLAN_CATALOG[p.planCode].clientWork.filter((w) => w.type === service).map((w) => w.name) : [],
    ),
  );
  for (const name of names.size > 0 ? names : [undefined]) {
    await createTask(
      tx,
      asAccountManager(actor),
      projectId,
      {
        title: name ?? CLIENT_WORK_TYPE_LABELS[service],
        clientType: service,
        ownerId: pmId ?? actor.id,
        priority: "medium",
        estimatedHours: 1,
      },
      { stage: "onboarded" },
    );
  }
}

/** Marks a form not needed once none of its work is agreed, and expects it again when some is. */
async function followForms(tx: Db, actor: StaffDto, projectId: string, list: AgreedList, changed: Set<Service>) {
  const agreed = new Set(list.services.filter((s) => s.agreed).map((s) => s.key));
  for (const type of BRIEF_TYPES) {
    const work = FORM_SERVICES[type];
    if (!work.some((s) => changed.has(s))) continue;
    const [form] = await tx
      .select({ status: briefs.status, sentOn: briefs.sentOn })
      .from(briefs)
      .where(and(eq(briefs.projectId, projectId), eq(briefs.type, type)));
    if (!form) continue;
    if (!work.some((s) => agreed.has(s))) {
      // What the client has already answered is kept as it is.
      if (["not_sent", "sent", "needs_information"].includes(form.status)) {
        await saveBrief(tx, actor, projectId, type, { status: "not_needed" });
      }
    } else {
      if (form.status === "not_needed") {
        await saveBrief(tx, actor, projectId, type, { status: form.sentOn ? "sent" : "not_sent" });
      }
      await syncCardBriefs(tx, projectId, type);
    }
  }
}

const sentence = (keys: readonly string[]) => keys.map(keyLabel).join(", ");

/**
 * The PM's new list. Work taken off it that nobody has begun is cancelled; for work under way the
 * PM says, card by card, whether to cancel or finish it. Work put on it gets its cards.
 */
export async function saveAgreedServices(db: Db, actor: StaffDto, projectId: string, input: unknown) {
  const values = parse(agreedSave, input);
  if (holdsSecret(values.reason)) throw new AppError(400, "Leave passwords and private details out of the reason");
  return db.transaction(async (tx) => {
    const id = await requireProject(tx, projectId);
    const [project] = await tx.select({ pmId: projects.pmId }).from(projects).where(eq(projects.id, id)).for("update");
    if (!canReview(actor, project.pmId)) {
      throw new AppError(403, "Only the project’s PM or an admin can change what was agreed");
    }
    const [current] = await tx.select().from(agreedServices).where(eq(agreedServices.projectId, id));
    const { plans, promised, list: before } = await readAgreed(tx, id);
    if (values.version !== versionOf(plans, current?.updatedAt, promised)) {
      throw new AppError(409, "The list or the plans changed while you had this open. Reload and check it again");
    }

    const next = differencesFor(plans, promised, values);
    const was = current ?? NO_DIFFERENCES;
    const list = agreedList(plans, next, promised);
    // Said in terms of the list, whichever way it was stored.
    const keysOf = (l: AgreedList) => [
      ...l.services.filter((s) => s.agreed).map((s) => serviceKey(s.key)),
      ...l.platforms.filter((p) => p.agreed).map((p) => `platform:${p.key}`),
      ...l.items.filter((i) => i.agreed).map((i) => itemKey(i.text)),
    ];
    const [had, has] = [keysOf(before), keysOf(list)];
    const gained = has.filter((k) => !had.includes(k));
    const lost = had.filter((k) => !has.includes(k));
    if (gained.length === 0 && lost.length === 0) return getAgreedServices(tx, actor, id);

    // The agent and the client emails read these lines.
    for (const key of next.added.filter((k) => k.startsWith("item:") && !was.added.includes(k))) {
      const found = screenText(keyLabel(key));
      if (found.length > 0) {
        throw new AppError(400, `"${keyLabel(key)}" cannot go on the list: it reads like ${found.map((r) => SCREEN_REASON_LABELS[r]).join(" and ")}`);
      }
    }

    const dropped = SERVICES.filter((s) => lost.includes(serviceKey(s)));
    const taken = SERVICES.filter((s) => gained.includes(serviceKey(s)));
    const affected = (await openCards(tx, id)).filter((c) => isService(c.type) && dropped.includes(c.type));
    const undecided = affected.filter((c) => isStarted(c.stage) && !values.startedCards[c.id]);
    if (undecided.length > 0) {
      throw new AppError(
        409,
        `Work has started on ${undecided.map((c) => `“${c.title}”`).join(", ")}. Say whether to cancel or finish it`,
      );
    }

    const now = new Date();
    const row = { removed: [...next.removed], added: [...next.added], reason: values.reason, changedById: actor.id, updatedAt: now };
    await tx
      .insert(agreedServices)
      .values({ ...row, projectId: id })
      .onConflictDoUpdate({ target: agreedServices.projectId, set: row });
    await recordChange(
      tx,
      actor,
      id,
      [
        "Agreed services changed.",
        lost.length > 0 ? `Not agreed any more: ${sentence(lost)}.` : null,
        gained.length > 0 ? `Now agreed: ${sentence(gained)}.` : null,
        `Reason: ${values.reason}`,
      ]
        .filter(Boolean)
        .join(" "),
    );

    for (const card of affected) {
      const name = SERVICE_LABELS[card.type as Service];
      if (isStarted(card.stage) && values.startedCards[card.id] === "finish") {
        await recordChange(tx, actor, id, `${name} is no longer agreed, but this work is to be finished. Reason: ${values.reason}`, undefined, card.id);
        continue;
      }
      await updateTask(tx, asAccountManager(actor), card.id, { stage: "cancelled" });
      await recordChange(tx, actor, id, `Cancelled because ${name.toLowerCase()} is not agreed with the client. Reason: ${values.reason}`, undefined, card.id);
    }
    for (const service of taken) await startWork(tx, actor, id, service, plans, project.pmId);
    await followForms(tx, actor, id, list, new Set([...dropped, ...taken]));
    return getAgreedServices(tx, actor, id);
  });
}

/** A new purchase is something the client agreed to, whatever was left out before. */
export async function agreeToPurchase(tx: Db, projectId: string, plan: ListedPlan) {
  const [row] = await tx.select().from(agreedServices).where(eq(agreedServices.projectId, projectId)).for("update");
  if (!row) return;
  const bought = new Set(planKeys(plan));
  await tx
    .update(agreedServices)
    .set({ removed: row.removed.filter((k) => !bought.has(k)), updatedAt: new Date() })
    .where(eq(agreedServices.projectId, projectId));
}
