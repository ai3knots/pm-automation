// What a client asks June to email them: a recap of the call, the link to a brief form,
// an email they can reply to with a file, or what their plan includes. On the call June
// only notes it; after the call the worker writes each one and sends it through the same
// gate as every email the AI writes. A plan summary always waits for a person, and
// anything that cannot be written is left as a draft, so nothing asked for is lost.
import { and, asc, eq, isNotNull, lte, or } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentProposals, agentSessions, aiRuns, callFollowUps, clients, projectPlans, projects, tasks } from "../../db/schema";
import { agreedLines, agreedPlatforms } from "../../lib/agreed-services";
import { BRIEF_TYPE_LABELS, type BriefType } from "../../lib/intake";
import { FOLLOW_UP_RULES, type FollowUpKind } from "../../lib/june";
import { redactText } from "../../lib/screen";
import { agentEntry, followUp } from "../agent/records";
import type { AgentServices } from "../agent/services";
import type { SessionRow } from "../agent/sessions";
import { addSystemProposal } from "../agent/proposals";
import { ANSWER_CARD, CALLBACK_CARD, FOR_CLIENT } from "../agent/report";
import { sameFollowUpLately } from "../memory/ledger";
import { formLink } from "../forms";
import { readAgreed } from "../agreed-services";
import { autonomyFor } from "./autopilot";
import { writeAndGate } from "./outreach";

export const FOLLOW_UP_PROMPT_VERSION = "june-follow-up-1";

const LABELS: Record<FollowUpKind, string> = {
  recap: "a recap of the call",
  form_link: "the link to a form",
  reply_thread: "an email to reply to",
  plan_summary: "a summary of what their plan includes",
};

/** A plan summary is about what was agreed: a person always reads it first. */
export const PLAN_SUMMARY_WAITS = "A plan summary always waits for a person";

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

async function clientOf(db: Db, projectId: string) {
  const [row] = await db
    .select({ name: clients.name, email: clients.email, book: projects.bookTitle })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, projectId));
  return row ?? null;
}

async function activePlans(db: Db, projectId: string) {
  return db
    .select()
    .from(projectPlans)
    .where(and(eq(projectPlans.projectId, projectId), eq(projectPlans.status, "active")));
}

type Asked = { kind: FollowUpKind; detail?: string; briefType?: BriefType };

/**
 * On the call: notes what the client asked to be emailed, and says what June may tell
 * them. When it can't be emailed (switched off, no address, no such form or plan), the
 * team gets a card instead and June says so.
 */
export async function requestFollowUp(db: Db, session: SessionRow, services: AgentServices, asked: Asked, now: Date) {
  // Said to the client in the email, so "my chapter" becomes "your chapter".
  const detail = asked.detail ? redactText(asked.detail).text.replace(/^my\b/i, "your") : null;
  const passOn = async (why: string) => {
    await followUp(db, session, `Send the client ${LABELS[asked.kind]}${detail ? `: ${detail}` : ""}`, now, {
      description: `They asked for it on a call. It wasn't emailed by itself: ${why}.`,
    });
    return { noted: true, emailed: false, say: "I've passed that on to the team." };
  };

  const already = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
  if (already.some((f) => f.kind === asked.kind)) {
    return { noted: true, emailed: true, say: "That's already noted to be sent after our call." };
  }
  if (already.length >= FOLLOW_UP_RULES.perCall) return passOn("the call had already asked for as many emails as one call may");
  // Asked for on an earlier call too: said so, not sent again.
  const earlier = await sameFollowUpLately(db, {
    clientId: session.clientId,
    mode: session.mode,
    kind: asked.kind,
    briefType: asked.briefType ?? null,
    exceptSessionId: session.id,
    now,
  });
  if (earlier) {
    return {
      noted: false,
      emailed: false,
      alreadySent: earlier.on,
      say:
        earlier.state === "sent"
          ? `That was emailed to you on ${earlier.on}. If you can't find it, I can pass that on to the team.`
          : `That's already with the team from our call on ${earlier.on}.`,
    };
  }

  const client = await clientOf(db, session.projectId);
  if (!client?.email) return passOn("there is no email address on record");
  if (asked.kind === "form_link") {
    if (!asked.briefType) return passOn("it wasn't clear which form");
    if (!formLink(asked.briefType, client.email, services.env)) return passOn("that form's link isn't set up");
  }
  if (asked.kind === "plan_summary" && (await activePlans(db, session.projectId)).length === 0) {
    return passOn("there is no active plan on record");
  }
  const { mode } = await autonomyFor(db, "call_follow_up", session.projectId, services.env);
  if (mode === "off") return passOn("emails asked for on calls are switched off");

  await db.insert(callFollowUps).values({
    sessionId: session.id,
    projectId: session.projectId,
    kind: asked.kind,
    detail,
    briefType: asked.kind === "form_link" ? asked.briefType : null,
    createdAt: now,
    updatedAt: now,
  });
  await agentEntry(db, session, `To email after the call: ${LABELS[asked.kind]}`, now);
  // Even on automatic a check may hold it for a person, so nothing here says when or that it will go.
  return { noted: true, emailed: true, say: "I've noted that. The team will check it and email it to you." };
}

/** What the client asked for on this call that is now with the team, as the client would read it. */
async function withTheTeam(db: Db, sessionId: string) {
  const cards = await db
    .select({ title: tasks.title, description: tasks.description })
    .from(tasks)
    .where(and(eq(tasks.agentSessionId, sessionId), eq(tasks.agentOrigin, "client_request")));
  const lines = cards.map((c) => {
    const said = c.description?.startsWith(FOR_CLIENT) ? c.description.slice(FOR_CLIENT.length).split("\n\n")[0] : null;
    if (said) return said;
    if (c.title.startsWith(CALLBACK_CARD)) return `A call back about ${c.title.slice(CALLBACK_CARD.length)}`;
    return c.title.startsWith(ANSWER_CARD) ? c.title.slice(ANSWER_CARD.length) : c.title;
  });
  const feedback = await db
    .select({ payload: agentProposals.payload })
    .from(agentProposals)
    .where(eq(agentProposals.sessionId, sessionId));
  for (const { payload } of feedback) {
    if (payload.kind === "revision_feedback") lines.push(`Your feedback on ${payload.work}`);
  }
  return [...new Set(lines.map((l) => redactText(l).text))].slice(0, 8);
}

/** What the client asked for, as the checker is told it. */
export function requestedLine(row: { kind: FollowUpKind; detail: string | null; briefType: BriefType | null }) {
  const form = row.kind === "form_link" && row.briefType ? ` (their ${BRIEF_TYPE_LABELS[row.briefType]} form)` : "";
  return `${LABELS[row.kind]}${form}${row.detail ? `: ${row.detail}` : ""}`;
}

export type Standard = { subject: string; text: string; instruction: string };

/** The plain text a person would send. The AI may improve the wording; a person gets it if not. */
export async function standardFor(db: Db, row: typeof callFollowUps.$inferSelect, session: SessionRow, env: Record<string, string | undefined>) {
  const client = await clientOf(db, row.projectId);
  if (!client?.email) return null;
  const hello = `Hi ${firstName(client.name)},`;
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

  switch (row.kind) {
    case "recap": {
      const confirmed = (session.callState?.confirmed ?? []).map((c) => `${c.topic}: ${c.fact}`);
      // Built from what the call left on record, in plain words that promise nothing.
      const withTeam = await withTheTeam(db, session.id);
      const parts = [
        hello,
        `Thanks for talking with June about "${client.book}". Here is a short recap.`,
        confirmed.length ? `What you confirmed:\n${list(confirmed)}` : "",
        withTeam.length ? `With the team to look at:\n${list(withTeam)}` : "",
        "If anything here doesn't look right, just reply to this email.",
      ].filter(Boolean);
      return {
        subject: `Recap of our call about ${client.book}`,
        text: redactText(parts.join("\n\n")).text,
        instruction:
          "The client asked for a recap of today's call with June. Write it from the standard text, keeping its points. Add nothing that isn't in the standard text or the facts.",
      };
    }
    case "form_link": {
      const type = row.briefType;
      const link = type ? formLink(type, client.email, env) : null;
      if (!type || !link) return null;
      const label = BRIEF_TYPE_LABELS[type];
      return {
        subject: `Your ${label} form`,
        text: `${hello}\n\nAs you asked on our call, here is the link to your ${label} form:\n${link}\n\nIf it asks for files, you can upload them there.`,
        instruction: `The client asked on a call for the link to their ${label} form. Send it, keeping the link exactly.`,
      };
    }
    case "reply_thread":
      return {
        subject: `Following up from our call about ${client.book}`,
        text: `${hello}\n\nAs you asked on our call, here is an email you can reply to${row.detail ? ` with ${row.detail}` : ""}. Just reply to this email and attach it whenever you're ready.`,
        instruction:
          "The client asked on a call for an email they can reply to with something they will send. Write a short email that invites them to reply with it.",
      };
    case "plan_summary": {
      const plans = await activePlans(db, row.projectId);
      if (plans.length === 0) return null;
      // What this client agreed to, which is often not everything the plan lists.
      const agreed = await readAgreed(db, row.projectId);
      const lines = agreedLines(agreed.plans, agreed.list).map((l) => l.text);
      if (lines.length === 0) return null;
      const platforms = agreedPlatforms(agreed.list).map((p) => p.label);
      const parts = [
        `${plans.map((p) => p.name).join(" and ")}:\n${list(lines)}${platforms.length > 0 ? `\nPublishing on: ${platforms.join(", ")}` : ""}`,
      ];
      return {
        subject: `What's included in your plan for ${client.book}`,
        text: `${hello}\n\nAs you asked on our call, here is what we agreed for your book.\n\n${parts.join("\n\n")}\n\nIf you have questions about any of it, just reply to this email.`,
        instruction:
          "The client asked on a call what their plan includes. Write it from the standard text, which is what was agreed with them, keeping every point. Never add prices, amounts or anything not listed.",
      };
    }
  }
}

type FollowUpRow = typeof callFollowUps.$inferSelect;

async function settle(db: Db, row: FollowUpRow, values: Partial<FollowUpRow>, now: Date) {
  await db
    .update(callFollowUps)
    .set({ ...values, updatedAt: now })
    .where(eq(callFollowUps.id, row.id));
}

/** Leaves the plain text for a person to send, so a request is never lost. */
async function leaveDraft(db: Db, row: FollowUpRow, standard: Standard, to: string, reason: string, now: Date) {
  const proposalId = await addSystemProposal(
    db,
    row.projectId,
    { kind: "email_draft", to, subject: standard.subject, text: standard.text, reason },
    now,
  );
  await settle(db, row, { state: "queued", proposalId }, now);
}

/**
 * After calls: writes and sends (or queues) what clients asked for. A recap waits a little
 * for the call's digest. A call whose time has run out counts as over, though nothing closed
 * it (one opened again for "one more thing" may never be closed). Returns how many were dealt with.
 */
export async function sendCallFollowUps(db: Db, services: AgentServices, now = new Date(), limit = 5) {
  const waiting = await db
    .select({ row: callFollowUps, session: agentSessions })
    .from(callFollowUps)
    .innerJoin(agentSessions, eq(agentSessions.id, callFollowUps.sessionId))
    .where(and(eq(callFollowUps.state, "waiting"), or(isNotNull(agentSessions.endedAt), lte(agentSessions.expiresAt, now))))
    .orderBy(asc(callFollowUps.createdAt))
    .limit(limit * 4);
  let done = 0;
  for (const { row, session } of waiting) {
    if (done >= limit) break;
    const waitedEnough =
      session.digest !== null ||
      now.getTime() - (session.endedAt ?? session.expiresAt).getTime() >= FOLLOW_UP_RULES.waitForDigestMinutes * 60_000;
    if (row.kind === "recap" && !waitedEnough) continue;
    done += 1;
    // A simulated call tests June; it never emails the client.
    if (session.mode === "simulated") {
      await settle(db, row, { state: "stopped", error: "From a simulated call; nothing is emailed" }, now);
      continue;
    }

    const standard = await standardFor(db, row, session, services.env);
    const client = await clientOf(db, row.projectId);
    if (!standard || !client?.email) {
      await settle(db, row, { state: "stopped", error: "There was nothing to send, or nowhere to send it" }, now);
      continue;
    }
    const ai = services.ai();
    if (!ai) {
      await leaveDraft(db, row, standard, client.email, "Asked for on a call. The AI is off, so it was not sent by itself.", now);
      continue;
    }
    const record = (values: Partial<typeof aiRuns.$inferInsert>) =>
      db.insert(aiRuns).values({
        job: "june_follow_up",
        projectId: row.projectId,
        inputHash: row.id,
        model: ai.config.analysisModel,
        promptVersion: FOLLOW_UP_PROMPT_VERSION,
        createdAt: now,
        ...values,
      });
    try {
      const mailbox = services.mailbox();
      const written = await writeAndGate(
        { db, provider: ai.provider, config: ai.config, mailbox: mailbox ? () => mailbox : null, env: services.env, now, projectId: row.projectId },
        {
          intent: "follow_up",
          instruction: standard.instruction,
          standard,
          mustWait: row.kind === "plan_summary" ? PLAN_SUMMARY_WAITS : undefined,
          requested: requestedLine(row),
          key: `followup:${row.id}`,
          // Asked for after hours, or too soon after other contact: it stays waiting and goes by
          // itself at the next allowed moment, rather than waiting for a person.
          mayDefer: true,
        },
      );
      if (written.outcomes.includes("deferred")) continue;
      await record({ inputTokens: written.tokens.input, outputTokens: written.tokens.output, result: { outcomes: written.outcomes } });
      if (written.emailId) await settle(db, row, { state: "sent", emailId: written.emailId }, now);
      else if (written.proposalId) await settle(db, row, { state: "queued", proposalId: written.proposalId }, now);
      else {
        await leaveDraft(db, row, standard, client.email, "Asked for on a call. The AI assistant did not write it, so here is the plain text.", now);
      }
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await record({ error: message });
      const attempts = row.attempts + 1;
      if (attempts >= FOLLOW_UP_RULES.attempts) {
        await leaveDraft(db, row, standard, client.email, "Asked for on a call. The AI assistant could not write it.", now);
        await settle(db, row, { attempts, error: message }, now);
      } else {
        await settle(db, row, { attempts, error: message }, now);
      }
    }
  }
  return done;
}
