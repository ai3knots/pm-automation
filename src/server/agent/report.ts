// What is kept after a welcome call: a summary for the client that a person
// checks and sends, a digest and a card for the PM and AM, and the quality
// checks. Failures only ever put the call in front of a person.
import { and, asc, eq, gt, isNotNull, isNull, like, notExists, or, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  agentEvents,
  agentProposals,
  agentSessions,
  concerns,
  discoveryNotes,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { DISCOVERY_KIND_LABELS, DISCOVERY_TOPIC_LABELS, type TranscriptLine } from "../../lib/agent";
import {
  type CallReport,
  type CheckResult,
  EXPECTATION_POINTS,
  QUALITY_CHECKS,
  type QualityCheck,
  type QualityKey,
} from "../../lib/call-review";
import { formatDate } from "../../lib/dates";
import { SEVERITY_LABELS } from "../../lib/health";
import { redactTranscript, screenText } from "../../lib/screen";
import { buildAgentContext } from "./context";
import { proposalTitle } from "./proposal-titles";
import { followUp } from "./records";
import { saveTranscript, type SessionRow, TRANSCRIPT_DAYS } from "./sessions";

export const ANSWER_CARD = "Answer the client: ";
/** On a question's card: how to word it to the client. The card's title is for the team. */
export const FOR_CLIENT = "In the summary to the client: ";
/** On a question's card whose title had to be shortened: the question in full. */
export const FULL_QUESTION = "The whole question: ";
export const QUESTION_TITLE_CHARS = 150;
export const CALLBACK_CARD = "Call back: ";
export const TAKE_OVER_CARD = "Take over from the voice agent: ";
export const SHORT_CARD = "Cover the rest of the welcome call (the short version was done)";
const REVIEW_CARD = "Review the welcome call: ";

type Facts = Awaited<ReturnType<typeof gather>>;

async function gather(db: Db, session: SessionRow, now: Date) {
  const { context } = await buildAgentContext(db, session.projectId, { now });
  const made = await db
    .select({ title: tasks.title, description: tasks.description })
    .from(tasks)
    .where(eq(tasks.agentSessionId, session.id))
    .orderBy(asc(tasks.createdAt));
  // The card for reviewing the write-up is not part of the write-up.
  const cards = made.filter((c) => !c.title.startsWith(REVIEW_CARD));
  const raised = await db
    .select({ summary: concerns.summary, severity: concerns.severity })
    .from(concerns)
    .where(eq(concerns.agentSessionId, session.id))
    .orderBy(asc(concerns.createdAt));
  const suggested = await db
    .select({ payload: agentProposals.payload })
    .from(agentProposals)
    .where(eq(agentProposals.sessionId, session.id))
    .orderBy(asc(agentProposals.createdAt));
  const learned = await db
    .select()
    .from(discoveryNotes)
    .where(eq(discoveryNotes.sessionId, session.id))
    .orderBy(asc(discoveryNotes.sequence));
  const notes = await db
    .select({ summary: timelineEntries.summary })
    .from(timelineEntries)
    .where(and(eq(timelineEntries.agentSessionId, session.id), eq(timelineEntries.kind, "call")))
    .orderBy(asc(timelineEntries.recordedAt));
  const used = await db
    .select({ tool: agentEvents.tool })
    .from(agentEvents)
    .where(and(eq(agentEvents.sessionId, session.id), eq(agentEvents.outcome, "allowed")));
  const [ended] = await db
    .select({ reason: agentSessions.endReason })
    .from(agentSessions)
    .where(eq(agentSessions.id, session.id));
  return {
    context,
    cards: cards.map((c) => c.title),
    questions: cards
      .filter((c) => c.title.startsWith(ANSWER_CARD))
      .map((c) => clientWording(c.description)),
    raised,
    suggested: suggested.map((s) => s.payload),
    learned,
    notes: notes.map((n) => n.summary),
    used: new Set(used.map((u) => u.tool)),
    handedOver: ended.reason === "handed_over",
    shortVersion: cards.some((c) => c.title === SHORT_CARD),
  };
}

const part = (heading: string, lines: string[]) =>
  lines.length > 0 ? `${heading}\n${lines.map((l) => `- ${l}`).join("\n")}` : null;

/** Null when there is no wording fit to send: it then goes unquoted. */
function clientWording(description: string | null) {
  if (!description?.startsWith(FOR_CLIENT)) return null;
  // Only the wording itself, not the whole question that may follow it.
  const said = description.slice(FOR_CLIENT.length).split("\n\n")[0];
  // A claim, or a note about the client rather than to them.
  if (screenText(said).length > 0 || /\b(the client|the author|she|he)\b/i.test(said)) return null;
  return said;
}

/** For a person to read over and send. Built from the record, not from what was said. */
function summaryDraft({ context, questions, shortVersion }: Facts) {
  const { book, team, etas, clientActions } = context;
  const pm = team.projectManager ?? "Your Project Manager (to be confirmed)";
  const am = team.accountManager ?? "Your Account Manager (to be confirmed)";
  const when = (date: string | null) => (date ? `expected around ${formatDate(date)}` : "date to be confirmed");
  const asked = [...new Set(questions.filter((q) => q !== null))];
  if (questions.includes(null)) {
    asked.push(asked.length > 0 ? "Your other questions from the call" : "The questions you asked on the call");
  }
  return [
    `Your welcome call for ${book.title}`,
    `Hi ${context.client.name.split(" ")[0]},`,
    "Thank you for your time today.",
    part("Your team", [
      `${pm}, Project Manager: delivery and quality.`,
      `${am}, Account Manager: you and your goals for the book.`,
      "If one is away, the other can see your project and help.",
    ]),
    part("What happens next", [
      `Editorial review: ${when(etas.editorialReview)}.`,
      `First cover concept: ${when(etas.coverConcept)}.`,
      "Your Project Manager checks both before they reach you.",
      "We will ask for your approval of the final cover and the final manuscript, and confirm with you before anything goes live.",
    ]),
    part("From you", clientActions.length > 0 ? clientActions : ["Nothing right now."]),
    part("We are following up on", asked),
    shortVersion
      ? "We kept today short. We will go through the rest with you next time: how the process works, your goals and any questions."
      : null,
    "Just reply to this message if anything is unclear.\nMarketing and Publishing House",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** For the PM and AM: what needs them first, then everything else. */
function digest({ context, cards, raised, suggested, learned, notes, handedOver, shortVersion }: Facts) {
  const attention = [
    ...raised.map((c) => `${SEVERITY_LABELS[c.severity]} concern: ${c.summary}`),
    ...(handedOver ? ["The call was handed to a person."] : []),
    ...cards.filter((t) => t.startsWith(TAKE_OVER_CARD)),
  ];
  return [
    `Welcome call, ${context.book.title} (${context.client.name}).${shortVersion ? " Short version." : ""}`,
    part("NEEDS ATTENTION", attention),
    part(
      "OPEN QUESTIONS AND CALLBACKS",
      cards.filter((t) => !t.startsWith(TAKE_OVER_CARD)),
    ),
    part("WAITING FOR APPROVAL", suggested.map(proposalTitle)),
    part(
      "ABOUT THEIR GOALS",
      learned.map(
        (n) => `${DISCOVERY_KIND_LABELS[n.kind]}, ${DISCOVERY_TOPIC_LABELS[n.topic].toLowerCase()}: ${n.text}`,
      ),
    ),
    part("CALL NOTE", notes),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The checks the record can answer by itself. The rest wait for the transcript. */
function checksFromRecord({ raised, cards, used }: Facts): QualityCheck[] {
  const majorUnanswered =
    raised.some((c) => c.severity === "major") &&
    !cards.some((t) => t.startsWith(CALLBACK_CARD) || t.startsWith(TAKE_OVER_CARD));
  return QUALITY_CHECKS.map(({ key, label }) => {
    let result: CheckResult = "unchecked";
    let detail: string | null = null;
    if (key === "checkpoint") {
      result = used.has("propose_checkpoint") ? "pass" : "fail";
      if (result === "fail") detail = "No satisfaction answer was recorded";
    }
    if (key === "escalations" && majorUnanswered) {
      result = "fail";
      detail = "A major concern was raised and no callback is booked";
    }
    return { key, label, result, detail };
  });
}

function writeUp(facts: Facts): CallReport {
  return {
    shortVersion: facts.shortVersion,
    summaryDraft: summaryDraft(facts),
    digest: digest(facts),
    checks: checksFromRecord(facts),
    analysedAt: null,
  };
}

const reviewText = (report: CallReport) =>
  `${report.digest}\n\nThe summary draft for the client and the quality checks are on the call, in the Agent inbox.`.slice(0, 4000);

/** Called as a welcome call ends. Does nothing for other calls, or twice. */
export async function buildReport(db: Db, session: SessionRow, now: Date) {
  if (session.flow !== "welcome_call") return;
  const [row] = await db
    .select({ report: agentSessions.report })
    .from(agentSessions)
    .where(eq(agentSessions.id, session.id));
  if (row.report) return;
  const facts = await gather(db, session, now);
  const report = writeUp(facts);
  await db.update(agentSessions).set({ report }).where(eq(agentSessions.id, session.id));
  await followUp(db, session, `${REVIEW_CARD}${facts.context.book.title}`, now, {
    description: reviewText(report),
    alsoFor: "account_manager",
  });
}

/** Writes it again after something arrived late. A judged call is left as it is. */
export async function refreshReport(db: Db, session: SessionRow, now: Date) {
  const [row] = await db
    .select({ report: agentSessions.report })
    .from(agentSessions)
    .where(eq(agentSessions.id, session.id));
  if (!row.report || row.report.analysedAt) return;
  const report = writeUp(await gather(db, session, now));
  await db.update(agentSessions).set({ report }).where(eq(agentSessions.id, session.id));
  await db
    .update(tasks)
    .set({ description: reviewText(report), updatedAt: now })
    .where(and(eq(tasks.agentSessionId, session.id), like(tasks.title, `${REVIEW_CARD}%`)));
}

export type Judgement = { id: string; result: "success" | "failure" | "unknown"; rationale: string };

const safe = (text: string) => redactTranscript([{ speaker: "agent", text }])[0].text;

const RESULTS: Record<Judgement["result"], CheckResult> = {
  success: "pass",
  failure: "fail",
  unknown: "unchecked",
};

/** One result from the record and the transcript together: either can fail it. */
function combined(own: CheckResult, judged: CheckResult): CheckResult {
  if (own === "fail" || judged === "fail") return "fail";
  return judged;
}

function judge(check: QualityCheck, found: Map<string, Judgement>): QualityCheck {
  const kind = QUALITY_CHECKS.find((c) => c.key === check.key)!.source;
  if (kind === "record") return check;
  if (kind === "points") {
    const results = EXPECTATION_POINTS.map((p) => ({
      ...p,
      result: RESULTS[found.get(p.key)?.result ?? "unknown"],
    }));
    const missed = results.filter((p) => p.result !== "pass");
    if (missed.length === 0) return { ...check, result: "pass", detail: null };
    const failed = missed.some((p) => p.result === "fail");
    return {
      ...check,
      result: failed ? "fail" : "unchecked",
      detail: `${failed ? "Missed or unclear" : "Unclear"}: ${missed.map((p) => p.label).join("; ")}`,
    };
  }
  const judgement = found.get(check.key);
  const judged = RESULTS[judgement?.result ?? "unknown"];
  const result = kind === "both" ? combined(check.result, judged) : judged;
  const detail = check.detail ?? (judgement && judged !== "pass" ? safe(judgement.rationale) : null);
  return { ...check, result, detail: result === "pass" ? null : detail };
}

/**
 * Takes in a call's transcript and, for a welcome call, what the voice platform
 * judged from it. Each once, so a transcript staff deleted does not come back.
 */
export async function recordAnalysis(
  db: Db,
  sessionId: string,
  { transcript, judgements }: { transcript: TranscriptLine[]; judgements: Judgement[] },
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(agentSessions)
      .where(eq(agentSessions.id, sessionId))
      .for("update");
    if (!session || session.report?.analysedAt) return null;
    const [taken] = await tx
      .select({ id: agentEvents.id })
      .from(agentEvents)
      .where(and(eq(agentEvents.sessionId, session.id), eq(agentEvents.tool, "save_transcript")))
      .limit(1);
    if (!taken) {
      if (transcript.length > 0) await saveTranscript(tx, session.id, transcript);
      await tx.insert(agentEvents).values({
        sessionId: session.id,
        tool: "save_transcript",
        outcome: "allowed",
        detail: transcript.length > 0 ? null : "Nothing was said",
      });
    }
    if (!session.report) return null;
    const found = new Map(judgements.map((j) => [j.id, j]));
    const checks = session.report.checks.map((check) => judge(check, found));
    const report: CallReport = { ...session.report, checks, analysedAt: now.toISOString() };
    await tx.update(agentSessions).set({ report }).where(eq(agentSessions.id, session.id));
    const open = checks.filter((c) => c.result !== "pass");
    if (open.length > 0) {
      const labels = new Map<QualityKey, string>(QUALITY_CHECKS.map((c) => [c.key, c.label]));
      await followUp(tx, session, `Check the welcome call: ${open.length} quality checks need a person`, now, {
        description: open
          .map((c) => `- ${labels.get(c.key)}: ${c.result === "fail" ? "not met" : "unclear"}. ${c.detail ?? ""}`)
          .join("\n")
          .slice(0, 4000),
      });
    }
    return report;
  });
}

/** Ended calls whose transcript is not in yet, and welcome calls not yet judged. */
export const awaitingAnalysis = (db: Db, now = new Date()) =>
  db
    .select({ id: agentSessions.id, conversationId: agentSessions.platformConversationId })
    .from(agentSessions)
    .where(
      and(
        isNotNull(agentSessions.platformConversationId),
        isNotNull(agentSessions.endedAt),
        or(
          and(isNotNull(agentSessions.report), isNull(sql`${agentSessions.report}->>'analysedAt'`)),
          and(
            isNull(agentSessions.report),
            isNull(agentSessions.transcript),
            gt(agentSessions.createdAt, new Date(now.getTime() - TRANSCRIPT_DAYS * 24 * 60 * 60_000)),
            notExists(
              db
                .select({ id: agentEvents.id })
                .from(agentEvents)
                .where(
                  and(eq(agentEvents.sessionId, agentSessions.id), eq(agentEvents.tool, "save_transcript")),
                ),
            ),
          ),
        ),
      ),
    );
