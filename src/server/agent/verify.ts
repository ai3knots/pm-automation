// Proving the caller is the client before June says anything about the book: a
// six-digit code sent to the email address or phone number on the client's record,
// read back on the call. Only a hash of the code is kept, it lasts ten minutes, and
// too many wrong tries close the door until a person calls.
import { createHash, randomInt, timingSafeEqual } from "node:crypto";

import { and, count, desc, eq, gt, isNull, sum } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions, agentVerifications, clients } from "../../db/schema";
import { CODE_RULES, type CodeChannel, maskEmail, maskPhone } from "../../lib/june";
import { AppError } from "../errors";
import { sendEmail } from "../mail";
import { mayText } from "../sms";
import { followUp } from "./records";
import type { AgentServices } from "./services";
import type { SessionRow } from "./sessions";

export const LOCKED_OUT =
  "The code could not be confirmed. Do not discuss the account: offer a call back from the team";

const hashCode = (sessionId: string, code: string) =>
  createHash("sha256").update(`${sessionId}:${code}`).digest();

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

type Way = { channel: CodeChannel; to: string };

/** The ways a code could reach this client now, best first. */
function waysToReach(
  contact: { email: string | null; phone: string | null },
  session: SessionRow,
  services: AgentServices,
  wanted?: CodeChannel,
): Way[] {
  const email: Way | null =
    contact.email && services.mailbox() ? { channel: "email", to: contact.email } : null;
  const sms: Way | null =
    contact.phone && services.texts().ready && mayText(contact.phone, services.env)
      ? { channel: "sms", to: contact.phone }
      : null;
  // A text to the number we just rang proves nothing new, so outbound calls prefer email.
  const preferred: CodeChannel = wanted ?? (session.direction === "inbound" ? "sms" : "email");
  const order = preferred === "sms" ? [sms, email] : [email, sms];
  return order.filter((w): w is Way => w !== null);
}

export async function sendCode(
  db: Db,
  session: SessionRow,
  services: AgentServices,
  wanted: CodeChannel | undefined,
  now = new Date(),
) {
  if (session.verification === "verified") return { alreadyVerified: true };
  if (session.verification === "failed") throw new AppError(403, LOCKED_OUT);

  const [{ thisCall }] = await db
    .select({ thisCall: count() })
    .from(agentVerifications)
    .where(eq(agentVerifications.sessionId, session.id));
  if (thisCall >= CODE_RULES.sendsPerCall) {
    throw new AppError(409, "No more codes can be sent on this call. Offer a call back from the team");
  }
  const [{ today }] = await db
    .select({ today: count() })
    .from(agentVerifications)
    .where(
      and(
        eq(agentVerifications.clientId, session.clientId),
        gt(agentVerifications.createdAt, ago(now, 24 * 60 * 60_000)),
      ),
    );
  if (today >= CODE_RULES.sendsPerDay) {
    throw new AppError(409, "No more codes can be sent today. Offer a call back from the team");
  }

  const [contact] = await db
    .select({ email: clients.email, phone: clients.phone })
    .from(clients)
    .where(eq(clients.id, session.clientId));
  const ways = waysToReach(contact, session, services, wanted);
  if (ways.length === 0) {
    throw new AppError(409, "There is no way to send a code right now. Offer a call back from the team");
  }

  const code = String(randomInt(0, 10 ** CODE_RULES.digits)).padStart(CODE_RULES.digits, "0");
  const spoken = `${code.slice(0, 3)} ${code.slice(3)}`;
  const text = `Your code for today's call with Marketing & Publishing House: ${spoken}\n\nIt works for ${CODE_RULES.minutesValid} minutes. If you are not on a call with us right now, you can ignore this message.`;

  let used: Way | null = null;
  let lastError: unknown = null;
  for (const way of ways) {
    try {
      if (way.channel === "email") {
        await sendEmail(
          db,
          services.mailbox()!,
          { to: way.to, subject: "Your code for today's call", text, projectId: session.projectId },
          { env: services.env, now, keptText: "(a one-time code for a call: not kept)", timelineNote: false },
        );
      } else {
        await services.texts().send({ to: way.to, text });
      }
      used = way;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!used) {
    if (lastError instanceof AppError) console.warn(`Code not sent: ${lastError.message}`);
    throw new AppError(502, "The code could not be sent. Offer a call back from the team");
  }

  // Only the newest code works.
  await db
    .update(agentVerifications)
    .set({ expiresAt: now })
    .where(and(eq(agentVerifications.sessionId, session.id), isNull(agentVerifications.usedAt)));
  await db.insert(agentVerifications).values({
    sessionId: session.id,
    clientId: session.clientId,
    channel: used.channel,
    codeHash: hashCode(session.id, code).toString("hex"),
    expiresAt: new Date(now.getTime() + CODE_RULES.minutesValid * 60_000),
    createdAt: now,
  });
  return {
    sent: true,
    channel: used.channel,
    to: used.channel === "email" ? maskEmail(used.to) : maskPhone(used.to),
    minutesValid: CODE_RULES.minutesValid,
  };
}

export async function checkCode(db: Db, session: SessionRow, given: string, now = new Date()) {
  if (session.verification === "verified") return { verified: true };
  if (session.verification === "failed") throw new AppError(403, LOCKED_OUT);

  const [{ triedSoFar }] = await db
    .select({ triedSoFar: sum(agentVerifications.tries) })
    .from(agentVerifications)
    .where(eq(agentVerifications.sessionId, session.id));
  const tried = Number(triedSoFar ?? 0);
  const [latest] = await db
    .select()
    .from(agentVerifications)
    .where(
      and(
        eq(agentVerifications.sessionId, session.id),
        isNull(agentVerifications.usedAt),
        gt(agentVerifications.expiresAt, now),
      ),
    )
    .orderBy(desc(agentVerifications.createdAt))
    .limit(1);
  if (!latest) {
    return { verified: false, attemptsLeft: CODE_RULES.tries - tried, say: "No code is waiting, or it ran out. Offer to send a new one" };
  }

  const digits = given.replace(/\D/g, "");
  const right =
    digits.length === CODE_RULES.digits &&
    timingSafeEqual(hashCode(session.id, digits), Buffer.from(latest.codeHash, "hex"));
  await db
    .update(agentVerifications)
    .set({ tries: latest.tries + 1, ...(right ? { usedAt: now } : {}) })
    .where(eq(agentVerifications.id, latest.id));

  if (right) {
    await db
      .update(agentSessions)
      .set({
        verification: "verified",
        verifiedAt: now,
        verificationMethod: latest.channel === "email" ? "otp_email" : "otp_sms",
        updatedAt: now,
      })
      .where(eq(agentSessions.id, session.id));
    return { verified: true };
  }

  const attemptsLeft = CODE_RULES.tries - (tried + 1);
  if (attemptsLeft <= 0) {
    await db
      .update(agentSessions)
      .set({ verification: "failed", updatedAt: now })
      .where(eq(agentSessions.id, session.id));
    await followUp(
      db,
      session,
      "A caller could not confirm their code on a call with June. Call the client yourself on the number on record",
      now,
    );
    return { verified: false, attemptsLeft: 0, say: LOCKED_OUT };
  }
  return { verified: false, attemptsLeft };
}
