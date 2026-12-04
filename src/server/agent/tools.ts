// What an agent can do. No tool takes a project: the session already names one.
// Each either reads the safe view, adds something that only makes people look
// sooner, or suggests a change for a person to approve.
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { agentSessions, briefs, concerns, consentEvents } from "../../db/schema";
import {
  type AgentToolName,
  CLIENT_FIELDS,
  FLOW_LABELS,
  HANDOVER_LABELS,
  HANDOVER_REASONS,
  PROJECT_FIELDS,
} from "../../lib/agent";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { CONCERN_SEVERITIES, HEALTH_RATINGS, SEVERITY_LABELS } from "../../lib/health";
import { BRIEF_TYPES } from "../../lib/intake";
import { sensitiveIn } from "../../lib/screen";
import { BRIEF_ANSWERS } from "../brief-schemas";
import { AppError } from "../errors";
import { clientUpdate, projectUpdate } from "../validation";
import { buildAgentContext } from "./context";
import { addProposal } from "./proposals";
import { asAnswer, missingQuestions } from "./questions";
import { agentEntry, followUp, whoHandles } from "./records";
import { endSession, type SessionRow } from "./sessions";

export const BAD_INPUT = "The input is not in the expected shape";
export const NEVER_STORE =
  "Leave out passwords, logins, dates of birth, home addresses and ID or payment details";

type Call = { db: Db; session: SessionRow; now: Date };

/** A tool: what it accepts, and what it does with it. */
function tool<S extends z.ZodType>(
  input: S,
  run: (call: Call, values: z.output<S>) => Promise<object>,
) {
  return (call: Call, raw: unknown) => {
    const parsed = input.safeParse(raw);
    // A fixed message: what an agent sent is never echoed into the record of its calls.
    if (!parsed.success) throw new AppError(400, BAD_INPUT);
    // Everything an agent writes is checked before anything is stored.
    if (strings(parsed.data).some((text) => sensitiveIn(text).length > 0)) {
      throw new AppError(400, NEVER_STORE);
    }
    return run(call, parsed.data);
  };
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

const words = (max: number) => z.string().trim().min(1).max(max);
const nothing = z.strictObject({});
const answer = z.union([words(5000), z.number(), z.boolean(), z.array(words(300)).max(30)]);

/** The value as the screen that edits this record would accept it. */
function accepted<S extends z.ZodType>(schema: S, field: string, value: unknown) {
  const parsed = schema.safeParse({ [field]: value });
  const kept = parsed.success ? (parsed.data as Record<string, unknown>)[field] : undefined;
  if (kept === undefined || kept === null) throw new AppError(400, BAD_INPUT);
  return kept;
}

export const TOOLS: Record<AgentToolName, (call: Call, input: unknown) => Promise<object>> = {
  // Every call opens by saying it is an AI and asking about recording.
  record_consent: tool(
    z.strictObject({ aiAccepted: z.boolean(), recordingAccepted: z.boolean() }),
    async ({ db, session, now }, { aiAccepted, recordingAccepted }) => {
      if (session.consent !== "not_asked") {
        throw new AppError(409, "Consent has already been answered on this call");
      }
      const evidence = `Answered when asked at the start of the call (${FLOW_LABELS[session.flow].toLowerCase()})`;
      const said = {
        clientId: session.clientId,
        method: "on_call",
        sessionId: session.id,
        evidence,
      } as const;
      await db.insert(consentEvents).values([
        { ...said, kind: "ai_calls", granted: aiAccepted },
        { ...said, kind: "recording", granted: recordingAccepted },
      ]);
      const agreed = aiAccepted && recordingAccepted;
      await db
        .update(agentSessions)
        .set({ consent: agreed ? "granted" : "declined" })
        .where(eq(agentSessions.id, session.id));
      if (agreed) {
        await agentEntry(db, session, "Said it is an AI; the caller agreed to carry on, recorded", now);
      } else {
        await followUp(db, session, "Call back: the client did not agree to a recorded AI call", now);
        await endSession(db, session.id, "consent_declined", now);
      }
      return { continue: agreed };
    },
  ),

  get_status: tool(nothing, async ({ db, session, now }) => {
    const { context } = await buildAgentContext(db, session.projectId, { now });
    if (!context.rules.handOverToHuman) return context;
    // Something is wrong: a person should do the talking, so the agent is not briefed.
    const { client, book, team, rules } = context;
    return { client, book, team, rules };
  }),

  log_concern: tool(
    z.strictObject({ summary: words(500), severity: z.enum(CONCERN_SEVERITIES) }),
    async ({ db, session, now }, { summary, severity }) => {
      const owner = await whoHandles(db, session.projectId);
      await db.insert(concerns).values({
        projectId: session.projectId,
        summary,
        severity,
        source: "agent",
        ownerId: owner.id,
      });
      await agentEntry(
        db,
        session,
        `${SEVERITY_LABELS[severity]} concern raised on a call: "${summary}"`,
        now,
      );
      return { handOverToHuman: severity === "major" };
    },
  ),

  log_open_question: tool(
    z.strictObject({ question: words(150) }),
    async ({ db, session, now }, { question }) => {
      await followUp(db, session, `Answer the client: ${question}`, now);
      return { logged: true };
    },
  ),

  schedule_callback: tool(
    z.strictObject({ about: words(120), preferredTime: words(50).optional() }),
    async ({ db, session, now }, { about, preferredTime }) => {
      const when = preferredTime ? ` (they asked for ${preferredTime})` : "";
      await followUp(db, session, `Call back: ${about}${when}`, now);
      return { logged: true };
    },
  ),

  transfer_to_human: tool(
    z.strictObject({ reason: z.enum(HANDOVER_REASONS) }),
    async ({ db, session, now }, { reason }) => {
      await followUp(db, session, `Take over from the voice agent: ${HANDOVER_LABELS[reason]}`, now);
      await endSession(db, session.id, "handed_over", now);
      return { handedOver: true };
    },
  ),

  log_call_note: tool(
    z.strictObject({ summary: words(1000) }),
    async ({ db, session, now }, { summary }) => {
      await agentEntry(db, session, summary, now, "call");
      return { logged: true };
    },
  ),

  end_call: tool(nothing, async ({ db, session, now }) => {
    await endSession(db, session.id, "completed", now);
    return { ended: true };
  }),

  get_missing_questions: tool(nothing, async ({ db, session, now }) => {
    const { context } = await buildAgentContext(db, session.projectId, { now });
    if (context.rules.handOverToHuman) return { handOverToHuman: true, questions: [] };
    return { handOverToHuman: false, ...(await missingQuestions(db, session.projectId)) };
  }),

  propose_answer: tool(
    z.strictObject({ briefType: z.enum(BRIEF_TYPES), field: words(60), value: answer }),
    async ({ db, session, now }, { briefType, field, value }) => {
      const asked = BRIEF_FIELDS[briefType].find((f) => f.key === field);
      if (!asked) throw new AppError(400, "That brief has no such question");
      if (asked.writtenOnly) {
        throw new AppError(403, "That question is collected in writing, not on a call");
      }
      const [brief] = await db
        .select({ id: briefs.id })
        .from(briefs)
        .where(and(eq(briefs.projectId, session.projectId), eq(briefs.type, briefType)));
      if (!brief) throw new AppError(409, "That brief is not tracked on this project");
      const kept = accepted(BRIEF_ANSWERS[briefType], field, asAnswer(asked, value)) as typeof value;
      await addProposal(db, session, { kind: "brief_answer", briefType, field, value: kept }, now);
      return { waitingForApproval: true };
    },
  ),

  propose_correction: tool(
    z.discriminatedUnion("target", [
      z.strictObject({
        target: z.literal("client"),
        field: z.enum(CLIENT_FIELDS),
        value: words(200),
      }),
      z.strictObject({
        target: z.literal("project"),
        field: z.enum(PROJECT_FIELDS),
        value: words(200),
      }),
    ]),
    async ({ db, session, now }, correction) => {
      const payload =
        correction.target === "client"
          ? {
              kind: "client_correction" as const,
              field: correction.field,
              value: accepted(clientUpdate, correction.field, correction.value) as string,
            }
          : {
              kind: "project_correction" as const,
              field: correction.field,
              value: accepted(projectUpdate, correction.field, correction.value) as string,
            };
      await addProposal(db, session, payload, now);
      return { waitingForApproval: true };
    },
  ),

  propose_checkpoint: tool(
    z.strictObject({ rating: z.enum(HEALTH_RATINGS), reason: words(500) }),
    async ({ db, session, now }, values) => {
      await addProposal(db, session, { kind: "health_checkpoint", ...values }, now);
      return { waitingForApproval: true };
    },
  ),

  propose_client_update: tool(
    z.strictObject({ summary: words(1000) }),
    async ({ db, session, now }, { summary }) => {
      await addProposal(db, session, { kind: "client_update", summary }, now);
      return { waitingForApproval: true };
    },
  ),
};
