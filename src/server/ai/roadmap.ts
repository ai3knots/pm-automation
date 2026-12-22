// The roadmap for a book: dates for its client work, drafted once the forms or the welcome call
// say what is needed, and set only when the PM approves them all together.
import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentProposals, agentSessions, briefs, handoffs, projects, tasks } from "../../db/schema";
import { missingAnswers } from "../../lib/brief-progress";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { dateIn, formatDate } from "../../lib/dates";
import type { ClientWorkType } from "../../lib/domain";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { planRoadmap, type RoadmapCard } from "../../lib/roadmap";
import { addSystemProposal } from "../agent/proposals";
import { businessTimeZone } from "../time-zone";
import { autonomyFor, logAiAction } from "./autopilot";
import { handoffOpen } from "./policy";

type Env = Record<string, string | undefined>;
type Extra = Map<string, { days: number; reason: string }>;

const keyOf = (items: { taskId: string }[]) => `roadmap:${items.map((i) => i.taskId).sort().join(",")}`;

/** The dates as they would be now, with what they rest on. */
async function draft(db: Db, projectId: string, now: Date, extra?: Extra) {
  const today = dateIn(businessTimeZone(), now);
  const [book] = await db
    .select({ title: projects.bookTitle, target: projects.clientTargetDate })
    .from(projects)
    .where(eq(projects.id, projectId));
  const [handoff] = await db
    .select({ manuscript: handoffs.manuscriptStatus, words: handoffs.manuscriptWordCount })
    .from(handoffs)
    .where(eq(handoffs.projectId, projectId));
  const cards = await db
    .select({ id: tasks.id, title: tasks.title, type: tasks.clientType, stage: tasks.stage, startDate: tasks.startDate, dueDate: tasks.dueDate })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.clientType), isNull(tasks.archivedAt)));
  const forms = await db
    .select({ type: briefs.type, status: briefs.status, answers: briefs.answers })
    .from(briefs)
    .where(eq(briefs.projectId, projectId));
  const [call] = await db
    .select({ at: agentSessions.endedAt })
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.projectId, projectId),
        eq(agentSessions.mode, "phone"),
        inArray(agentSessions.flow, ["welcome_call", "all_in_one"]),
        isNotNull(agentSessions.endedAt),
        isNotNull(agentSessions.transcript),
      ),
    )
    .orderBy(desc(agentSessions.endedAt))
    .limit(1);

  // A form counts as in once it came back, or once its questions were answered on a call.
  const isIn = (f: (typeof forms)[number]) =>
    f.status === "submitted" ||
    f.status === "accepted" ||
    (f.answers !== null &&
      missingAnswers(f.type, f.answers).every((q) => BRIEF_FIELDS[f.type].find((b) => b.key === q.key)?.writtenOnly));
  const asked = forms.filter((f) => f.status !== "not_needed");
  const formWords = forms.find((f) => f.type === "editing_proofreading")?.answers?.wordCount;
  const words = typeof formWords === "number" ? formWords : handoff?.words;

  const plan = planRoadmap({
    today,
    cards: cards.map((c): RoadmapCard => ({ ...c, type: c.type as ClientWorkType })),
    formsOut: asked.filter((f) => !isIn(f)).map((f) => f.type),
    manuscript: handoff?.manuscript ?? null,
    targetDate: book?.target ?? null,
    extra,
  });
  const evidence = [
    ...asked.filter(isIn).map((f) => `${BRIEF_TYPE_LABELS[f.type]} form`),
    call?.at ? `Welcome call on ${formatDate(dateIn(businessTimeZone(), call.at))}` : "No welcome call recorded yet",
    ...(words ? [`${words.toLocaleString("en-US")} words`] : []),
  ];
  return { ...plan, evidence, key: keyOf(plan.items) };
}

/** The cards that can be given dates now and are in no roadmap a person has, or turned down. Null: none. */
export async function roadmapReady(db: Db, projectId: string, now: Date, env?: Env) {
  if ((await autonomyFor(db, "card_changes", projectId, env)).mode === "off") return null;
  if (await handoffOpen(db, projectId)) return null;
  const { items, key } = await draft(db, projectId, now);
  if (items.length === 0) return null;
  const made = await db
    .select({ payload: agentProposals.payload })
    .from(agentProposals)
    .where(and(eq(agentProposals.projectId, projectId), inArray(agentProposals.status, ["pending", "rejected"])));
  if (made.some((p) => p.payload.kind === "roadmap" && p.payload.key === key)) return null;
  return { key, cards: items.map((i) => ({ cardId: i.taskId, title: i.work })) };
}

/** Drafts the roadmap for the PM. A newer one takes the place of one still waiting. */
export async function draftRoadmap(
  db: Db,
  input: { projectId: string; extra: Extra; now: Date; env?: Env },
): Promise<{ ok: true; output: Record<string, unknown> } | { ok: false; reasons: string[] }> {
  const { projectId, extra, now, env } = input;
  const autonomy = await autonomyFor(db, "card_changes", projectId, env);
  if (autonomy.mode === "off") return { ok: false, reasons: [autonomy.why ?? "This kind of action is switched off"] };
  if (await handoffOpen(db, projectId)) return { ok: false, reasons: ["The PM has not accepted the sales handoff yet"] };
  if (!(await roadmapReady(db, projectId, now, env))) {
    return { ok: false, reasons: ["Nothing new can be dated, or this roadmap is already with the PM or was turned down"] };
  }
  const { items, waiting, fit, late, evidence, key } = await draft(db, projectId, now, extra);
  await db.transaction(async (tx) => {
    const old = await tx
      .select({ id: agentProposals.id, payload: agentProposals.payload })
      .from(agentProposals)
      .where(and(eq(agentProposals.projectId, projectId), eq(agentProposals.status, "pending")));
    const replaced = old.filter((p) => p.payload.kind === "roadmap").map((p) => p.id);
    if (replaced.length > 0) {
      await tx
        .update(agentProposals)
        .set({ status: "expired", decidedAt: now, updatedAt: now })
        .where(inArray(agentProposals.id, replaced));
    }
    const proposalId = await addSystemProposal(tx, projectId, { kind: "roadmap", key, items, waiting, fit, late, evidence }, now);
    await logAiAction(tx, {
      projectId,
      kind: "card_changes",
      mode: autonomy.mode,
      decision: "queued",
      summary: `Drafted a roadmap for ${items.map((i) => i.work).join(", ")}`,
      reason: "The PM approves the dates",
      proposalId,
      now,
    });
  });
  return {
    ok: true,
    output: { dated: items.map(({ work, startDate, dueDate }) => ({ work, startDate, dueDate })), notDatedYet: waiting, fit },
  };
}
