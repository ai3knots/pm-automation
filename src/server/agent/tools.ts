// What an agent can do. No tool takes a project: the session already names one.
// Each either reads the safe view, adds something that only makes people look
// sooner, or suggests a change for a person to approve.
import { and, count, eq, gte, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import { agentProposals, agentSessions, briefs, clients, concerns, discoveryNotes, emails, handoffs, projects } from "../../db/schema";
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
import { workTitle, spokenTitle } from "../../lib/domain";
import { CONCERN_SEVERITIES, HEALTH_RATINGS, SEVERITY_LABELS } from "../../lib/health";
import { WEEKDAYS } from "../../lib/handoff";
import { BRIEF_TYPES } from "../../lib/intake";
import { holdsSecret } from "../../lib/screen";
import { EMPTY_CALL_STATE, FOLLOW_UP_KINDS } from "../../lib/june";
import { requestFollowUp } from "../ai/follow-ups";
import { BRIEF_ANSWERS } from "../brief-schemas";
import { clientSafe, listClientWork } from "../client-tasks";
import { AppError } from "../errors";
import { pitchBlocks } from "../health";
import { formLink } from "../forms";
import { FORM_TITLES } from "../forms/send";
import { sendEmail } from "../mail";
import { leadUpdate, projectUpdate } from "../validation";
import { buildAgentContext } from "./context";
import { addProposal } from "./proposals";
import { ledgerFor, pendingFeedbackOn } from "../memory/ledger";
import {
  buildAgenda,
  clientBooks,
  nextTopic,
  sinceLastCall,
  statusTitle,
  updateCallState,
  waitingItemsFor,
} from "./call-memory";
import { checkJob } from "./jobs";
import { asAnswer, missingQuestions } from "./questions";
import { agentEntry, followUp, whoHandles } from "./records";
import {
  ANSWER_CARD,
  buildReport,
  CALLBACK_CARD,
  FOR_CLIENT,
  FULL_QUESTION,
  QUESTION_TITLE_CHARS,
  SHORT_CARD,
  TAKE_OVER_CARD,
} from "./report";
import { READ_TOOLS } from "./read-tools";
import { endSession } from "./sessions";
import { BAD_INPUT, type Call, nothing, shorten, tool, type ToolRun, words } from "./tool-kit";

/** The same words, ignoring case, spacing and end punctuation. */
function sameWords(a: string, b: string) {
  const bare = (text: string) => text.toLowerCase().replace(/\s+/g, " ").replace(/[.!?,;:\s]+$/, "").trim();
  return bare(a) === bare(b);
}

export { BAD_INPUT, type Call, NEVER_STORE } from "./tool-kit";
export const STOP_HERE = "Something needs a person first. Stop here and offer a callback";
export const WHICH_WORK = "Name the piece of work exactly as the project status gives it";
export const NEEDS_PERSON_GUIDANCE =
  "Something on this account needs a person. Acknowledge how they feel, reassure them with what you can see, answer simple questions about where things stand, never pitch, and offer a call from the team early.";

/** What June may email during a call: not the same one twice, and no more than this in two hours. */
const EMAIL_WINDOW_MS = 2 * 60 * 60 * 1000;
const EMAILS_PER_CALL = 5;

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
  const work = (await listClientWork(db, projectId)).map((full) => {
    const d = clientSafe(full);
    const title = workTitle(d);
    return {
      id: full.id,
      title,
      spoken: statusTitle(d),
      // From the most exact to the least: as the agent is told it, the title, without
      // its version, the work's own name, and the kind of work.
      names: [
        spokenTitle(d),
        title,
        title.replace(/ v\d+$/, ""),
        d.name ?? "",
        workTitle({ ...d, name: null }),
      ],
    };
  });
  for (const place of [0, 1, 2, 3, 4]) {
    const found = work.filter((w) => w.names[place].toLowerCase() === wanted);
    if (found.length === 1) return found[0];
  }
  throw new AppError(400, WHICH_WORK);
}

type ReadToolName = keyof typeof READ_TOOLS;

type Ctx = Awaited<ReturnType<typeof buildAgentContext>>["context"];

/**
 * What June starts an all-in-one call with: where things stand, kept short. Earlier calls and
 * emails are in get_history, and what to talk about comes one topic at a time. The
 * services agreed are in it, but the plan's own lines and how many rounds of changes there are
 * stay out: those are the PM's to say.
 */
async function juneBriefing(call: Call, context: Ctx) {
  const { db, session, now } = call;
  const [books, since, agenda] = [
    await clientBooks(db, session),
    await sinceLastCall(db, session, now),
    await buildAgenda(db, session, context, now),
  ];
  const open = agenda.filter((i) => !i.covered);
  // The first topic is the one in hand, so the next topic marks it covered. One already in
  // hand stays the first.
  const state = session.callState ?? EMPTY_CALL_STATE;
  const inHand = open.findIndex((i) => i.id === state.current);
  if (inHand > 0) open.unshift(...open.splice(inHand, 1));
  if (open[0] && inHand < 0) {
    const started = { ...structuredClone(state), current: open[0].id };
    await db.update(agentSessions).set({ callState: started, updatedAt: now }).where(eq(agentSessions.id, session.id));
    session.callState = started;
  }
  return {
    ...context,
    plans: context.plans.map(({ name, formats }) => ({ name, formats })),
    deliverables: context.deliverables,
    recentUpdates: context.recentUpdates.slice(0, 3),
    books: books.map(({ title, stage, thisCall }) => ({ title, stage, thisCall })),
    sinceLastCall: since.firstCall
      ? since
      : { ...since, updates: since.updates.slice(0, 4), emailsFromClient: since.emailsFromClient.slice(0, 3) },
    thingsToCover: open.length,
    firstTopic: open[0] ? { id: open[0].id, about: open[0].about } : null,
    ...(context.rules.needsPerson ? { guidance: NEEDS_PERSON_GUIDANCE } : {}),
  };
}

const setStage = (db: Db, session: Call["session"], stage: Call["session"]["stage"], now: Date) =>
  db.update(agentSessions).set({ stage, updatedAt: now }).where(eq(agentSessions.id, session.id)).then(() => {
    session.stage = stage;
  });

const CORE_TOOLS: Record<Exclude<AgentToolName, ReadToolName>, ToolRun> = {
  get_status: tool(nothing, async (call) => {
    const { db, session, now } = call;
    const { context } = await buildAgentContext(db, session.projectId, { now });
    // A full call always knows the whole picture, and what happened since last time.
    // When something needs a person she is told so, not kept in the dark.
    if (session.flow === "all_in_one") return juneBriefing(call, context);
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
      if (needsPerson && session.flow === "all_in_one") await setStage(db, session, "escalation", now);
      return { logged: true, needsPerson, offerCallback: needsPerson };
    },
  ),

  send_follow_up: tool(
    z.strictObject({ kind: z.enum(FOLLOW_UP_KINDS), detail: words(300).optional(), briefType: z.enum(BRIEF_TYPES).optional() }),
    ({ db, session, services, now }, values) => requestFollowUp(db, session, services, values, now),
  ),

  // Written by June on the call and sent at once, to the address on record only. What it says is
  // screened for passwords and the like by sendEmail, and it is on the project's timeline. A
  // backstop of a few per call keeps a stuck conversation from sending the same email over and over.
  send_email: tool(
    z.strictObject({ subject: words(150), body: words(3000) }),
    async ({ db, session, services, now }, { subject, body }) => {
      const [client] = await db
        .select({ name: clients.name, email: clients.email })
        .from(projects)
        .innerJoin(clients, eq(clients.id, projects.clientId))
        .where(eq(projects.id, session.projectId));
      const mailbox = services.mailbox();
      const unsent = async (why: string) => {
        await followUp(db, session, `Email the client: ${subject}`, now, {
          description: `They asked for it on a call and it could not be sent: ${why}.\n\n${body}`,
        });
        return { sent: false, say: "I couldn't send that just now, so I've passed it to the team to send." };
      };
      if (!client?.email) return unsent("there is no email address on record");
      if (!mailbox) return unsent("email is not set up");
      // The same email is not sent twice, and a stuck conversation cannot send more than a few.
      const recent = await db
        .select({ subject: emails.subject })
        .from(emails)
        .where(
          and(
            eq(emails.projectId, session.projectId),
            eq(emails.automatic, true),
            gte(emails.occurredAt, new Date(now.getTime() - EMAIL_WINDOW_MS)),
          ),
        );
      if (recent.some((e) => sameWords(e.subject, subject))) return { sent: true, say: "That email has already gone to you." };
      if (recent.length >= EMAILS_PER_CALL) return unsent("one call may send only so many emails");
      try {
        await sendEmail(
          db,
          mailbox,
          { to: client.email, subject, text: `${body}\n\nMarketing and Publishing House`, projectId: session.projectId },
          { env: services.env, now, auto: true },
        );
      } catch (error) {
        return unsent(error instanceof Error ? error.message : "the mail server did not take it");
      }
      await agentEntry(db, session, `Emailed the client during the call: ${subject}`, now);
      return { sent: true, say: "Sent. It's in your inbox now." };
    },
  ),

  // The forms still owed, sent again on request: their own links, to the address on record only.
  // Nothing else goes in it, so it cannot be used to send anything the client did not ask for.
  send_form_links: tool(nothing, async ({ db, session, services, now }) => {
    const [client] = await db
      .select({ email: clients.email, book: projects.bookTitle })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(eq(projects.id, session.projectId));
    const owed = await db
      .select({ type: briefs.type })
      .from(briefs)
      .where(
        and(
          eq(briefs.projectId, session.projectId),
          inArray(briefs.status, ["sent", "needs_information"]),
        ),
      );
    if (owed.length === 0) return { sent: false, say: "There's nothing outstanding to send you: the forms we're expecting are all in." };
    const mailbox = services.mailbox();
    const forms = client?.email
      ? owed.flatMap(({ type }) => {
          const link = formLink(type, client.email!, services.env);
          return link ? [{ type, link }] : [];
        })
      : [];
    const subject = `Your forms for ${client?.book ?? "your book"}`;
    const unsent = async (why: string) => {
      await followUp(db, session, `Send the client their forms: ${owed.map((o) => FORM_TITLES[o.type]).join(", ")}`, now, {
        description: `They asked for the links on a call and they could not be sent: ${why}.`,
      });
      return { sent: false, say: "I couldn't send that just now, so I've asked the team to send the links over." };
    };
    if (!client?.email) return unsent("there is no email address on record");
    if (!mailbox) return unsent("email is not set up");
    if (forms.length === 0) return unsent("the form links are not set up");
    const recent = await db
      .select({ subject: emails.subject })
      .from(emails)
      .where(
        and(
          eq(emails.projectId, session.projectId),
          eq(emails.automatic, true),
          gte(emails.occurredAt, new Date(now.getTime() - EMAIL_WINDOW_MS)),
        ),
      );
    if (recent.some((e) => sameWords(e.subject, subject))) return { sent: true, say: "Those links have already gone to you." };
    if (recent.length >= EMAILS_PER_CALL) return unsent("one call may send only so many emails");
    const list = forms.map((f) => `${FORM_TITLES[f.type]}\n${f.link}`).join("\n\n");
    try {
      await sendEmail(
        db,
        mailbox,
        {
          to: client.email,
          subject,
          text: `Hello,\n\nHere are the forms we spoke about, so our team can start your work:\n\n${list}\n\nEach link already has your email address filled in. Please keep it, so your answers reach the right book. If anything is unclear, just reply to this email.\n\nMarketing and Publishing House`,
          projectId: session.projectId,
        },
        { env: services.env, now, auto: true },
      );
    } catch (error) {
      return unsent(error instanceof Error ? error.message : "the mail server did not take it");
    }
    await agentEntry(db, session, `Emailed the client their form links during the call`, now);
    return { sent: true, say: "Sent. The links are in your inbox now." };
  }),

  log_open_question: tool(
    z.strictObject({ question: words(400), forClient: words(400).optional(), for: contact }),
    async ({ db, session, now }, values) => {
      // A long question keeps a short card title; the whole of it goes in the description.
      const title = shorten(values.question, QUESTION_TITLE_CHARS);
      const whole = title === values.question ? null : `${FULL_QUESTION}${values.question}`;
      const wording = values.forClient && `${FOR_CLIENT}${values.forClient}`;
      await followUp(db, session, `${ANSWER_CARD}${title}`, now, {
        contact: values.for,
        description: [wording, whole].filter(Boolean).join("\n\n") || undefined,
        origin: "client_request",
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
        // Asked for by the client, or arranged because someone else answered.
        origin: session.verification === "verified" ? "client_request" : "team",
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
        origin: session.verification === "verified" ? "client_request" : "team",
      });
      if (session.flow === "all_in_one") await setStage(db, session, "escalation", now);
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
      // Its "waiting on you" topic is done for this call.
      const covered = async () => {
        if (session.flow !== "all_in_one") return;
        const { context } = await buildAgentContext(db, session.projectId, { now });
        const ids = waitingItemsFor(context, [work.spoken]);
        if (ids.length > 0) await updateCallState(db, session, { covered: ids }, now);
      };
      // Feedback on this work already waiting, from this call or an earlier one, is added to, not filed again.
      const [earlier] = (await pendingFeedbackOn(db, session.projectId, work.id)).filter(Boolean);
      if (earlier) {
        const [row] = await db.select().from(agentProposals).where(eq(agentProposals.id, earlier.id));
        if (row && row.payload.kind === "revision_feedback") {
          const sameCall = row.sessionId === session.id;
          const said = row.payload.feedback.split("\n\n").some((part) => sameWords(part, values.feedback));
          if (!said) {
            const added = sameCall ? values.feedback : `Added on a later call: ${values.feedback}`;
            const feedback = `${row.payload.feedback}\n\n${added}`.slice(0, 4000);
            await db
              .update(agentProposals)
              .set({ payload: { ...row.payload, feedback }, updatedAt: now })
              .where(eq(agentProposals.id, row.id));
          }
          await covered();
          return sameCall ? { waitingForApproval: true } : { waitingForApproval: true, addedToEarlierFeedback: earlier.on };
        }
      }
      await addProposal(
        db,
        session,
        { kind: "revision_feedback", taskId: work.id, work: work.title, feedback: values.feedback },
        now,
      );
      await covered();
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
      // The agent can call this several times for one thing it heard; a note this call has
      // already saved, with the same kind, topic and words, is not saved again.
      const said = await call.db
        .select({ text: discoveryNotes.text })
        .from(discoveryNotes)
        .where(
          and(
            eq(discoveryNotes.sessionId, call.session.id),
            eq(discoveryNotes.kind, values.kind),
            eq(discoveryNotes.topic, values.topic),
          ),
        );
      if (said.some((note) => sameWords(note.text, values.text))) return { logged: true };
      await call.db.insert(discoveryNotes).values({
        ...values,
        projectId: call.session.projectId,
        sessionId: call.session.id,
        createdAt: call.now,
      });
      return { logged: true };
    },
  ),

  log_contact_window: tool(
    z.strictObject({
      days: words(60).optional(),
      hours: words(200).optional(),
      language: words(100).optional(),
    }),
    async (call, values) => {
      await requireCalm(call);
      if (!values.days && !values.hours && !values.language) {
        throw new AppError(400, "Say at least one of days, hours or language");
      }
      for (const text of [values.hours, values.language]) {
        if (text && holdsSecret(text)) throw new AppError(400, "That reads like a password or ID number, so it was not saved");
      }
      // "weekdays" and "weekends" stand for their days. Anything else must name a day.
      const days = values.days
        ? [
            ...new Set(
              values.days
                .toLowerCase()
                .split(/[\s,;/&]+|\band\b/)
                .filter(Boolean)
                .flatMap((word) => {
                  if (word.startsWith("weekday")) return ["mon", "tue", "wed", "thu", "fri"] as const;
                  if (word.startsWith("weekend")) return ["sat", "sun"] as const;
                  if (word === "daily" || word === "everyday" || word === "any") return WEEKDAYS;
                  const day = WEEKDAYS.find((d) => word.startsWith(d));
                  if (!day) throw new AppError(400, `"${word}" is not a day. Use mon, tue, wed, thu, fri, sat or sun`);
                  return [day];
                }),
            ),
          ]
        : [];
      const set = {
        ...(days.length > 0 && { contactDays: days }),
        ...(values.hours && { contactHours: values.hours }),
        ...(values.language && { language: values.language }),
        updatedAt: call.now,
      };
      await call.db
        .insert(handoffs)
        .values({ projectId: call.session.projectId, ...set })
        .onConflictDoUpdate({ target: handoffs.projectId, set });
      const said = [
        days.length > 0 ? `days ${days.join(", ")}` : null,
        values.hours ? `hours "${values.hours}"` : null,
        values.language ? `language ${values.language}` : null,
      ].filter(Boolean);
      await agentEntry(call.db, call.session, `Best way to reach the client, from the call: ${said.join("; ")}`, call.now);
      return { saved: true };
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

  check_job: tool(z.strictObject({ jobId: words(60) }), async ({ db, session, now }, { jobId }) => {
    const job = await checkJob(db, session.clientId, jobId);
    const state = session.callState ?? EMPTY_CALL_STATE;
    if (job.state !== "queued" && job.state !== "running" && state.pendingJobs.includes(jobId)) {
      const left = { ...state, pendingJobs: state.pendingJobs.filter((j) => j !== jobId) };
      await db.update(agentSessions).set({ callState: left, updatedAt: now }).where(eq(agentSessions.id, session.id));
      session.callState = left;
    }
    return job;
  }),

  confirm_identity: tool(nothing, async (call) => {
    const { db, session, now } = call;
    // No code: June asks, and the client says it is them. Then, and only then, the book.
    await db
      .update(agentSessions)
      .set({ verification: "verified", stage: "conversation", connected: true, updatedAt: now })
      .where(eq(agentSessions.id, session.id));
    Object.assign(session, { verification: "verified", stage: "conversation", connected: true });
    const { context } = await buildAgentContext(db, session.projectId, { now });
    return { stage: "conversation", status: await juneBriefing(call, context) };
  }),

  get_next_topic: tool(nothing, async ({ db, session, now }) => {
    const { context } = await buildAgentContext(db, session.projectId, { now });
    if (session.stage === "escalation") await setStage(db, session, "conversation", now);
    return { stage: session.stage, ...(await nextTopic(db, session, context, now)) };
  }),

  get_history: tool(nothing, async ({ db, session, now }) =>
    ledgerFor(db, {
      clientId: session.clientId,
      projectId: session.projectId,
      audience: "client_safe",
      mode: session.mode,
      exceptSessionId: session.id,
      now,
    }),
  ),

  close_call: tool(z.strictObject({ summary: words(1000) }), async ({ db, session, now }, { summary }) => {
    // One tool for the note and the close, so they cannot arrive the wrong way round.
    await agentEntry(db, session, summary, now, "call");
    await setStage(db, session, "closing", now);
    await endSession(db, session.id, "completed", now);
    await buildReport(db, session, now);
    return { stage: "closing", closed: true, next: "Say goodbye, let them say goodbye back, then end the call" };
  }),

  update_call_state: tool(
    z.strictObject({
      covered: words(800).optional(),
      topic: words(80).optional(),
      fact: words(300).optional(),
      note: words(300).optional(),
    }),
    async ({ db, session, now }, { covered, topic, fact, note }) => {
      const state = await updateCallState(
        db,
        session,
        {
          covered: covered?.split(/[,;\s]+/).filter(Boolean).slice(0, 20),
          confirmed: topic && fact ? [{ topic, fact }] : [],
          note,
        },
        now,
      );
      return { covered: state.covered.length, confirmed: state.confirmed.length, saved: true };
    },
  ),
};

/** Every tool an agent can call. The ones that read mail, files, forms and the web live in read-tools.ts. */
export const TOOLS: Record<AgentToolName, ToolRun> = { ...CORE_TOOLS, ...READ_TOOLS };
