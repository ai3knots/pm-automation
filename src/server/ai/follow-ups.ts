// What a client asks June to email them: a recap of the call, the link to a brief form,
// an email they can reply to with a file, or what their plan includes. On the call June
// only notes it; after the call the worker writes each one and sends it through the same
// gate as every email the AI writes. A plan summary always waits for a person, and
// anything that cannot be written is left as a draft, so nothing asked for is lost.
import { and, asc, eq, isNotNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions, aiRuns, callFollowUps, clients, projectPlans, projects } from "../../db/schema";
import { BRIEF_TYPE_LABELS, type BriefType, PUBLISHING_PLATFORM_LABELS } from "../../lib/intake";
import { FOLLOW_UP_RULES, type FollowUpKind } from "../../lib/june";
import { redactText } from "../../lib/screen";
import { agentEntry, followUp } from "../agent/records";
import type { AgentServices } from "../agent/services";
import type { SessionRow } from "../agent/sessions";
import { addSystemProposal } from "../agent/proposals";
import { formLink } from "../forms";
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
    return { noted: true, emailed: false, say: "I've asked the team to send that to you." };
  };

  const already = await db.select().from(callFollowUps).where(eq(callFollowUps.sessionId, session.id));
  if (already.some((f) => f.kind === asked.kind)) {
    return { noted: true, emailed: true, say: "That's already noted to be sent after our call." };
  }
  if (already.length >= FOLLOW_UP_RULES.perCall) return passOn("the call had already asked for as many emails as one call may");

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
  const checkedFirst = mode !== "auto" || asked.kind === "plan_summary";
  return {
    noted: true,
    emailed: true,
    // Even on automatic, a check may hold it for a person, so nothing here says when.
    say: checkedFirst
      ? "The team will check it and send it to you."
      : "It'll be emailed to you after our call, once it's been checked.",
  };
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
      const digest = session.digest;
      const confirmed = (session.callState?.confirmed ?? []).map((c) => `${c.topic}: ${c.fact}`);
      const parts = [
        hello,
        `Thanks for talking with June about "${client.book}". Here is a short recap.`,
        confirmed.length ? `What you confirmed:\n${list(confirmed)}` : "",
        digest?.weSaidWeWould.length ? `What the team is doing next:\n${list(digest.weSaidWeWould)}` : "",
        digest?.openQuestions.length ? `Still being looked into:\n${list(digest.openQuestions)}` : "",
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
      const parts = plans.map((plan) => {
        const platforms = plan.platforms?.length
          ? `\nPublishing on: ${plan.platforms.map((p) => PUBLISHING_PLATFORM_LABELS[p]).join(", ")}`
          : "";
        return `${plan.name} includes:\n${list(plan.inclusions)}${platforms}`;
      });
      return {
        subject: `What's included in your plan for ${client.book}`,
        text: `${hello}\n\nAs you asked on our call, here is what your plan includes.\n\n${parts.join("\n\n")}\n\nIf you have questions about any of it, just reply to this email.`,
        instruction:
          "The client asked on a call what their plan includes. Write it from the standard text, keeping every point. Never add prices, amounts or anything not listed.",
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
 * for the call's digest. Returns how many were dealt with.
 */
export async function sendCallFollowUps(db: Db, services: AgentServices, now = new Date(), limit = 5) {
  const waiting = await db
    .select({ row: callFollowUps, session: agentSessions })
    .from(callFollowUps)
    .innerJoin(agentSessions, eq(agentSessions.id, callFollowUps.sessionId))
    .where(and(eq(callFollowUps.state, "waiting"), isNotNull(agentSessions.endedAt)))
    .orderBy(asc(callFollowUps.createdAt))
    .limit(limit * 4);
  let done = 0;
  for (const { row, session } of waiting) {
    if (done >= limit) break;
    const waitedEnough =
      session.digest !== null ||
      now.getTime() - session.endedAt!.getTime() >= FOLLOW_UP_RULES.waitForDigestMinutes * 60_000;
    if (row.kind === "recap" && !waitedEnough) continue;
    done += 1;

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
          escalated: true,
        },
      );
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
