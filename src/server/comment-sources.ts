// Validates AI-emitted source citations against real records on the project.
// Cross-project or fabricated IDs are dropped silently; quotes are screened.
import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { agentSessions, briefs, emails, handoffs } from "../db/schema";
import { FLOW_LABELS } from "../lib/agent";
import type { CommentSource, SourceRef } from "../lib/comment-sources";
import { dateIn, formatDate } from "../lib/dates";
import { BRIEF_TYPE_LABELS } from "../lib/intake";
import { sensitiveIn } from "../lib/screen";
import { businessTimeZone } from "./time-zone";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanQuote(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().slice(0, 200);
  if (!trimmed || sensitiveIn(trimmed).length > 0) return undefined;
  return trimmed;
}

/** Resolves each candidate source reference against `projectId`, dropping invalid or duplicate entries. */
export async function verifyCommentSources(
  db: Db,
  projectId: string,
  refs: SourceRef[],
): Promise<CommentSource[]> {
  if (refs.length === 0) return [];
  const zone = businessTimeZone();
  const seen = new Set<string>();
  const verified: CommentSource[] = [];

  for (const ref of refs) {
    const quote = cleanQuote(ref.quote);
    if (ref.kind === "call") {
      if (!UUID.test(ref.sessionId)) continue;
      const key = `call:${ref.sessionId}`;
      if (seen.has(key)) continue;
      const [session] = await db
        .select({ id: agentSessions.id, flow: agentSessions.flow, createdAt: agentSessions.createdAt })
        .from(agentSessions)
        .where(and(eq(agentSessions.id, ref.sessionId), eq(agentSessions.projectId, projectId)));
      if (!session) continue;
      seen.add(key);
      verified.push({
        kind: "call",
        sessionId: session.id,
        label: `${FLOW_LABELS[session.flow]} (${formatDate(dateIn(zone, session.createdAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "email") {
      if (!UUID.test(ref.emailId)) continue;
      const key = `email:${ref.emailId}`;
      if (seen.has(key)) continue;
      const [mail] = await db
        .select({ id: emails.id, subject: emails.subject, occurredAt: emails.occurredAt })
        .from(emails)
        .where(and(eq(emails.id, ref.emailId), eq(emails.projectId, projectId)));
      if (!mail) continue;
      seen.add(key);
      const subject = mail.subject.trim() || "Email";
      const safeSubject = sensitiveIn(subject).length > 0 ? "Client email" : subject.slice(0, 60);
      verified.push({
        kind: "email",
        emailId: mail.id,
        label: `Email: ${safeSubject} (${formatDate(dateIn(zone, mail.occurredAt))})`,
        ...(quote ? { quote } : {}),
      });
    } else if (ref.kind === "brief") {
      const key = `brief:${ref.briefType}`;
      if (seen.has(key)) continue;
      const [brief] = await db
        .select({ id: briefs.id })
        .from(briefs)
        .where(and(eq(briefs.projectId, projectId), eq(briefs.type, ref.briefType)));
      if (!brief) continue;
      seen.add(key);
      verified.push({
        kind: "brief",
        briefType: ref.briefType,
        label: BRIEF_TYPE_LABELS[ref.briefType],
        ...(quote ? { quote } : {}),
      });
    } else {
      const key = "handoff";
      if (seen.has(key)) continue;
      const [handoff] = await db
        .select({ projectId: handoffs.projectId })
        .from(handoffs)
        .where(eq(handoffs.projectId, projectId));
      if (!handoff) continue;
      seen.add(key);
      verified.push({
        kind: "handoff",
        label: "Sales handoff",
        ...(quote ? { quote } : {}),
      });
    }
  }
  return verified;
}
