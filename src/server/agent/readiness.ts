// Whether a call may start. The voice agent does not ring somebody who asked it
// not to or whose account needs a person, and it does not welcome a client until
// the team has done its homework.
import { and, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { briefs, clients, deliverables, handoffs, projects } from "../../db/schema";
import type { AgentFlow } from "../../lib/agent";
import type { Readiness, ReadinessCheck } from "../../lib/call-review";
import { pitchBlocks } from "../health";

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
  const items = await db
    .select({
      type: deliverables.type,
      status: deliverables.status,
      dueDate: deliverables.dueDate,
    })
    .from(deliverables)
    .where(
      and(
        eq(deliverables.projectId, projectId),
        isNull(deliverables.archivedAt),
        inArray(
          deliverables.type,
          ETA_TYPES.map((t) => t.type),
        ),
      ),
    );
  const undated = ETA_TYPES.filter(({ type }) => {
    const own = items.filter((d) => d.type === type);
    // Already with the client, or approved: there is nothing left to estimate.
    return !own.some((d) => d.dueDate || d.status === "with_client" || d.status === "approved");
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
    {
      label: "First dates set",
      ok: undated.length === 0,
      detail: undated.length === 0 ? null : `Add an expected date for the ${undated.join(" and ")}`,
    },
    {
      label: "Cover form received",
      ok: coverIn,
      detail: coverIn ? null : "The client’s cover form is not in yet",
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
  ];
  return { ready: checks.every((c) => c.ok), checks };
}
