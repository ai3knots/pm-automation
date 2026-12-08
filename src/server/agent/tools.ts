// What an agent can do. No tool takes a project: the session already names one.
// Each either reads the safe view, adds something that only makes people look
// sooner, or suggests a change for a person to approve.
import { and, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { agentSessions, briefs, clients, concerns, discoveryNotes } from "../../db/schema";
import {
  type AgentToolName,
  CALL_VERSIONS,
  CLIENT_FIELDS,
  CONTACTS,
  DISCOVERY_KINDS,
  DISCOVERY_TOPICS,
  HANDOVER_LABELS,
  HANDOVER_REASONS,
  PROJECT_FIELDS,
  VOICEMAIL_RETRY,
} from "../../lib/agent";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { deliverableTitle, spokenTitle } from "../../lib/domain";
import { CONCERN_SEVERITIES, HEALTH_RATINGS, SEVERITY_LABELS } from "../../lib/health";
import { BRIEF_TYPES } from "../../lib/intake";
import { sensitiveIn } from "../../lib/screen";
import { BRIEF_ANSWERS } from "../brief-schemas";
import { clientSafe, listDeliverables } from "../deliverables";
import { AppError } from "../errors";
import { pitchBlocks } from "../health";
import { leadUpdate, projectUpdate } from "../validation";
import { buildAgentContext } from "./context";
import { addProposal } from "./proposals";
import { asAnswer, missingQuestions } from "./questions";
import { agentEntry, followUp, whoHandles } from "./records";
import {
  ANSWER_CARD,
  buildReport,
  CALLBACK_CARD,
  FOR_CLIENT,
  SHORT_CARD,
  TAKE_OVER_CARD,
} from "./report";
import { endSession, type SessionRow } from "./sessions";

export const BAD_INPUT = "The input is not in the expected shape";
export const NEVER_STORE =
  "Leave out passwords, logins, dates of birth, home addresses and ID or payment details";
export const STOP_HERE = "Something needs a person first. Stop here and offer a callback";
export const WHICH_WORK = "Name the piece of work exactly as the project status gives it";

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
const contact = z.enum(CONTACTS).optional();

/** The value as the screen that edits this record would accept it. */
function accepted<S extends z.ZodType>(schema: S, field: string, value: unknown) {
  const parsed = schema.safeParse({ [field]: value });
  const kept = parsed.success ? (parsed.data as Record<string, unknown>)[field] : undefined;
  if (kept === undefined || kept === null) throw new AppError(400, BAD_INPUT);
  return kept;
}

/** Discovery, brief questions and good news all stop while the account needs a person. */
async function requireCalm({ db, session }: Call) {
  if ((await pitchBlocks(db, session.clientId)).length > 0) throw new AppError(409, STOP_HERE);
}

/** The one piece of work on this project that goes by that name. */
async function namedWork(db: Db, projectId: string, said: string) {
  const wanted = said.toLowerCase();
  const work = (await listDeliverables(db, projectId)).map((full) => {
    const d = clientSafe(full);
    const title = deliverableTitle(d);
    return {
      id: full.id,
      title,
      // From the most exact to the least: as the agent is told it, the title, without
      // its version, the work's own name, and the kind of work.
      names: [
        spokenTitle(d),
        title,
        title.replace(/ v\d+$/, ""),
        d.name ?? "",
        deliverableTitle({ ...d, name: null }),
      ],
    };
  });
  for (const place of [0, 1, 2, 3, 4]) {
    const found = work.filter((w) => w.names[place].toLowerCase() === wanted);
    if (found.length === 1) return found[0];
  }
  throw new AppError(400, WHICH_WORK);
}

export const TOOLS: Record<AgentToolName, (call: Call, input: unknown) => Promise<object>> = {
  get_status: tool(nothing, async ({ db, session, now }) => {
    const { context } = await buildAgentContext(db, session.projectId, { now });
    if (!context.rules.needsPerson) return context;
    // Something is wrong: a person should do the talking, so the agent is not briefed.
    const { today, client, book, team, callbackSlots, rules } = context;
    return { today, client: { name: client.name }, book: { title: book.title }, team, callbackSlots, rules };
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
        agentSessionId: session.id,
        ownerId: owner.id,
      });
      await agentEntry(
        db,
        session,
        `${SEVERITY_LABELS[severity]} concern raised on a call: "${summary}"`,
        now,
      );
      const needsPerson = severity === "major";
      return { logged: true, needsPerson, offerCallback: needsPerson };
    },
  ),

  log_open_question: tool(
    z.strictObject({ question: words(150), forClient: words(150).optional(), for: contact }),
    async ({ db, session, now }, values) => {
      await followUp(db, session, `${ANSWER_CARD}${values.question}`, now, {
        contact: values.for,
        description: values.forClient && `${FOR_CLIENT}${values.forClient}`,
      });
      return { logged: true };
    },
  ),

  schedule_callback: tool(
    z.strictObject({ about: words(120), preferredTime: words(50).optional(), for: contact }),
    async ({ db, session, now }, values) => {
      const when = values.preferredTime ? ` (they asked for ${values.preferredTime})` : "";
      await followUp(db, session, `${CALLBACK_CARD}${values.about}${when}`, now, {
        contact: values.for,
      });
      return { logged: true };
    },
  ),

  transfer_to_human: tool(
    z.strictObject({
      reason: z.enum(HANDOVER_REASONS),
      for: contact,
      preferredTime: words(50).optional(),
    }),
    async ({ db, session, now }, values) => {
      const when = values.preferredTime ? ` (they asked for ${values.preferredTime})` : "";
      await followUp(db, session, `${TAKE_OVER_CARD}${HANDOVER_LABELS[values.reason]}${when}`, now, {
        contact: values.for,
      });
      await endSession(db, session.id, "handed_over", now);
      await buildReport(db, session, now);
      return { handedOver: true };
    },
  ),

  log_call_note: tool(
    z.strictObject({ summary: words(1000), version: z.enum(CALL_VERSIONS).optional() }),
    async ({ db, session, now }, { summary, version }) => {
      await agentEntry(db, session, summary, now, "call");
      if (version === "short") await followUp(db, session, SHORT_CARD, now);
      return { logged: true };
    },
  ),

  end_call: tool(nothing, async ({ db, session, now }) => {
    await endSession(db, session.id, "completed", now);
    await buildReport(db, session, now);
    return { ended: true };
  }),

  get_missing_questions: tool(nothing, async ({ db, session, now }) => {
    const { context } = await buildAgentContext(db, session.projectId, { now });
    if (context.rules.needsPerson) return { needsPerson: true, questions: [] };
    return { needsPerson: false, ...(await missingQuestions(db, session.projectId)) };
  }),

  propose_answer: tool(
    z.strictObject({ briefType: z.enum(BRIEF_TYPES), field: words(60), value: answer }),
    async (call, { briefType, field, value }) => {
      const { db, session, now } = call;
      await requireCalm(call);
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
              value: accepted(leadUpdate, correction.field, correction.value) as string,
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
    async (call, { summary }) => {
      await requireCalm(call);
      await addProposal(call.db, call.session, { kind: "client_update", summary }, call.now);
      return { waitingForApproval: true };
    },
  ),

  capture_revision_feedback: tool(
    z.strictObject({ work: words(250), feedback: words(2000) }),
    async ({ db, session, now }, values) => {
      const work = await namedWork(db, session.projectId, values.work);
      await addProposal(
        db,
        session,
        { kind: "revision_feedback", deliverableId: work.id, work: work.title, feedback: values.feedback },
        now,
      );
      // Nothing about the work changes until a person has read it.
      return { waitingForApproval: true };
    },
  ),

  log_discovery: tool(
    z.strictObject({
      kind: z.enum(DISCOVERY_KINDS),
      topic: z.enum(DISCOVERY_TOPICS),
      text: words(500),
    }),
    async (call, values) => {
      await requireCalm(call);
      await call.db.insert(discoveryNotes).values({
        ...values,
        projectId: call.session.projectId,
        sessionId: call.session.id,
        createdAt: call.now,
      });
      return { logged: true };
    },
  ),

  flag_do_not_call: tool(nothing, async ({ db, session, now }) => {
    const changed = await db
      .update(clients)
      .set({ doNotCallAt: now, doNotCallSessionId: session.id, updatedAt: now })
      .where(and(eq(clients.id, session.clientId), isNull(clients.doNotCallAt)))
      .returning({ id: clients.id });
    if (changed.length > 0) {
      await agentEntry(db, session, "Do not call switched on: the client asked on a call", now);
      await followUp(db, session, "The client asked the voice agent to stop calling them", now);
    }
    return { doNotCall: true };
  }),

  log_voicemail: tool(nothing, async ({ db, session, now }) => {
    const [{ earlier }] = await db
      .select({ earlier: count() })
      .from(agentSessions)
      .where(
        and(
          eq(agentSessions.projectId, session.projectId),
          eq(agentSessions.flow, session.flow),
          eq(agentSessions.endReason, "voicemail"),
        ),
      );
    // One retry, then it is for a person.
    await followUp(
      db,
      session,
      earlier === 0
        ? `Voicemail left: try them again ${VOICEMAIL_RETRY}`
        : "Voicemail left again: please reach them yourself",
      now,
    );
    await endSession(db, session.id, "voicemail", now);
    return { logged: true };
  }),
};
