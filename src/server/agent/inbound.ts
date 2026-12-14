// A client ringing in. ElevenLabs asks this, as the call connects, who is calling and
// what June should know; the answer binds the call to a session on the caller's book.
// There is no code check: the number on record is taken as the client. A caller ID can
// be faked, so decide on a check of some kind before this is switched on.
//
// Built but not connected: nothing happens unless INBOUND_CALLS_ENABLED is "true", and
// the push never attaches this to a phone number. While off, every call gets the same
// fixed answer and nothing is written.
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { agentEvents, clients, projects } from "../../db/schema";
import { maskPhone, SESSION_TOKEN_VARIABLE } from "../../lib/june";
import { buildAgentContext } from "./context";
import { createSession } from "./sessions";
import { type AgentEnv, requireFlowOn } from "./settings";

/** Matches what the dialer fills in on an outbound call. Kept here so the CRM need not import voice/. */
export const INBOUND_PLACEHOLDERS = {
  client_first_name: "there",
  book_title: "your book",
  pm_name: "your Project Manager",
  am_name: "your Account Manager",
  caller_known: "no",
};

const asked = z.object({
  caller_id: z.string().trim().max(40).optional(),
  agent_id: z.string().max(200).optional(),
  called_number: z.string().max(40).optional(),
  call_sid: z.string().max(200).optional(),
});

const reply = (variables: Record<string, string>) => ({
  type: "conversation_initiation_client_data" as const,
  dynamic_variables: variables,
});

const digitsOf = (phone: string) => phone.replace(/\D/g, "");

export const inboundEnabled = (env: AgentEnv = process.env as AgentEnv) =>
  (env as Record<string, string | undefined>).INBOUND_CALLS_ENABLED === "true";

/**
 * What June is told at the start of an inbound call. A caller on exactly one client's
 * record gets a session on that client's most recent book.
 * Anyone else gets no session: June can only say the team will be in touch.
 */
export async function answerInbound(
  db: Db,
  body: unknown,
  { env = process.env as AgentEnv, now = new Date() }: { env?: AgentEnv; now?: Date } = {},
) {
  if (!inboundEnabled(env)) {
    console.info("An inbound call came in while inbound calls are switched off");
    return reply({ ...INBOUND_PLACEHOLDERS, inbound: "off" });
  }
  const parsed = asked.safeParse(body);
  const caller = parsed.success ? digitsOf(parsed.data.caller_id ?? "") : "";
  if (caller.length < 8) return reply(INBOUND_PLACEHOLDERS);

  // The same number may be written many ways on a record; compare the digits only.
  const matches = await db
    .select({ id: clients.id, name: clients.name, phone: clients.phone })
    .from(clients)
    .where(sql`regexp_replace(coalesce(${clients.phone}, ''), '\\D', '', 'g') = ${caller}`)
    .limit(2);
  if (matches.length !== 1) {
    console.info(`Inbound call from ${maskPhone(`+${caller}`)}: ${matches.length === 0 ? "no" : "more than one"} client on record`);
    return reply(INBOUND_PLACEHOLDERS);
  }
  const [client] = matches;
  const [book] = await db
    .select({ id: projects.id, title: projects.bookTitle })
    .from(projects)
    .where(and(eq(projects.clientId, client.id), ne(projects.state, "cancelled")))
    .orderBy(desc(projects.updatedAt))
    .limit(1);
  if (!book) return reply(INBOUND_PLACEHOLDERS);

  await requireFlowOn(db, "all_in_one", env);
  const { token } = await db.transaction(async (tx) => {
    const made = await createSession(tx, {
      projectId: book.id,
      flow: "all_in_one",
      mode: "phone",
      verification: "verified",
      direction: "inbound",
      callerNumber: `+${caller}`,
      now,
    });
    await tx.insert(agentEvents).values({
      sessionId: made.session.id,
      tool: "start_session",
      outcome: "allowed",
      detail: "Inbound call from the number on the client's record",
    });
    return made;
  });
  const { context } = await buildAgentContext(db, book.id, { now });
  return reply({
    ...INBOUND_PLACEHOLDERS,
    client_first_name: client.name.split(" ")[0],
    book_title: book.title,
    pm_name: context.team.projectManager?.split(" ")[0] ?? INBOUND_PLACEHOLDERS.pm_name,
    am_name: context.team.accountManager?.split(" ")[0] ?? INBOUND_PLACEHOLDERS.am_name,
    caller_known: "yes",
    [SESSION_TOKEN_VARIABLE]: token,
  });
}
