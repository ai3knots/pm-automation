// Whether a call may start. The voice agent does not ring somebody who asked it
// not to or whose account needs a person, and it does not welcome a client until
// the team has done its homework.
import { and, count, eq, notInArray, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentProposals, briefs, clients, handoffs, projects } from "../../db/schema";
import { MEMORY_LIMITS } from "../../lib/ai-memory";
import type { AgentFlow } from "../../lib/agent";
import type { Readiness, ReadinessCheck } from "../../lib/call-review";
import { listClientWork } from "../client-tasks";
import { pitchBlocks } from "../health";
import { missingQuestions } from "./questions";

const ETA_TYPES = [
  { type: "editorial_review", label: "editorial review" },
  { type: "cover", label: "cover concept" },
] as const;

/** Rules for every kind of call. */
async function everyCall(db: Db, clientId: string): Promise<ReadinessCheck[]> {
  const [client] = await db
    .select({ doNotCallAt: clients.doNotCallAt })
    .from(clients)
    .where(eq(clients.id, clientId));
  const blocks = await pitchBlocks(db, clientId);
  return [
    {
      label: "Do not call is off",
      ok: !client.doNotCallAt,
      detail: client.doNotCallAt ? "This client is marked Do not call" : null,
    },
    {
      label: "No Red health or open major concern",
      ok: blocks.length === 0,
      detail:
        blocks.length === 0
          ? null
          : `A person should call: ${blocks.map((b) => b.bookTitle).join(", ")} needs attention`,
    },
  ];
}

async function welcomeChecks(db: Db, projectId: string): Promise<ReadinessCheck[]> {
  const [handoff] = await db.select().from(handoffs).where(eq(handoffs.projectId, projectId));
  const confirmed = handoff?.status === "confirmed";
  const decided = !handoff?.promises?.length || handoff.promisesReviewedAt !== null;
  const items = await listClientWork(db, projectId);
  const undated = ETA_TYPES.filter(({ type }) => {
    // June gives no date for work on hold, so it does not count.
    const own = items.filter((d) => d.type === type && d.status !== "on_hold");
    // No such work on the book: there is no date to give. Already with the client, or
    // approved: there is nothing left to estimate.
    return own.length > 0 && !own.some((d) => d.dueDate || d.status === "with_client" || d.status === "approved");
  }).map((t) => t.label);
  const [cover] = await db
    .select({ status: briefs.status })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), eq(briefs.type, "cover_design")));
  // A book bought without a cover has no questionnaire to wait for.
  const coverIn = !cover || (cover.status !== "not_sent" && cover.status !== "sent");
  return [
    {
      label: "Handoff confirmed",
      ok: confirmed,
      detail: confirmed ? null : "Confirm the handoff first",
    },
    {
      label: "Every sales promise decided",
      ok: decided,
      detail: decided ? null : "The PM has to say which promises the agent may repeat",
    },
    // These two are shown but do not hold the call up: the work is dated from what the call and
    // the forms bring in, and the call is often what gets the form filled in.
    {
      label: "First dates set",
      ok: true,
      detail:
        undated.length === 0
          ? null
          : `None yet for the ${undated.join(" and ")}. This does not hold up the call: June gives no dates`,
    },
    {
      label: "Cover form",
      ok: true,
      detail: coverIn ? "Received" : "Not in yet. This does not hold up the call: June can remind them",
    },
  ];
}

/** Whether there is something to ask, a form the client has been sent, and no pile of answers waiting to be filed. */
async function briefChecks(db: Db, projectId: string): Promise<ReadinessCheck[]> {
  const [handoff] = await db.select().from(handoffs).where(eq(handoffs.projectId, projectId));
  const confirmed = handoff?.status === "confirmed";
  const open = await db
    .select({ status: briefs.status })
    .from(briefs)
    .where(and(eq(briefs.projectId, projectId), notInArray(briefs.status, ["accepted", "not_needed"])));
  const sent = open.some((b) => b.status !== "not_sent");
  const { remaining } = await missingQuestions(db, projectId);
  const [{ waiting }] = await db
    .select({ waiting: count() })
    .from(agentProposals)
    .where(
      and(
        eq(agentProposals.projectId, projectId),
        eq(agentProposals.status, "pending"),
        sql`${agentProposals.payload}->>'kind' = 'brief_answer'`,
      ),
    );
  const piled = waiting > MEMORY_LIMITS.unfiledAnswers;
  return [
    { label: "Handoff confirmed", ok: confirmed, detail: confirmed ? null : "Confirm the handoff first" },
    {
      label: "A brief form has been sent",
      ok: sent,
      detail: sent ? null : "No brief form has been sent to the client yet",
    },
    {
      label: "Something is left to ask",
      ok: remaining > 0,
      detail: remaining > 0 ? null : "Every question that can be asked on a call has an answer or is waiting for approval",
    },
    {
      label: "Earlier answers are filed",
      ok: !piled,
      detail: piled
        ? `${waiting} answers from earlier calls are waiting to be decided. Decide them first, so the client is not asked again`
        : null,
    },
  ];
}

export async function callReadiness(db: Db, projectId: string, flow: AgentFlow): Promise<Readiness> {
  const [{ clientId }] = await db
    .select({ clientId: projects.clientId })
    .from(projects)
    .where(eq(projects.id, projectId));
  const checks = [
    ...(await everyCall(db, clientId)),
    ...(flow === "welcome_call" ? await welcomeChecks(db, projectId) : []),
    ...(flow === "brief_gathering" ? await briefChecks(db, projectId) : []),
  ];
  return { ready: checks.every((c) => c.ok), checks };
}
