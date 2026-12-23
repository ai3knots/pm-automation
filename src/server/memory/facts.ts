// The project agent's memory of a client. The AI may add a fact only with a record behind it,
// which is checked here, and what a person confirmed or removed is never the AI's to change.
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../db/client";
import {
  agentProposals,
  agentSessions,
  aiActions,
  briefs,
  clientFacts,
  clientQuestions,
  comments,
  emails,
  handoffs,
  leadNotes,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { FLOW_LABELS } from "../../lib/agent";
import { agreementForJune, FACT_KINDS, FACT_LIMITS, juneMayUse, FACT_SOURCES, type FactDto, type FactKind, type FactSource } from "../../lib/client-facts";
import { dateIn, formatDate } from "../../lib/dates";
import { BRIEF_TYPE_LABELS, BRIEF_TYPES } from "../../lib/intake";
import { sensitiveIn } from "../../lib/screen";
import { businessTimeZone } from "../time-zone";

const uuid = z.uuid();

/** A source as the AI names it. It counts only once the record is found. */
export const factSourceRef = z.strictObject({
  kind: z.enum(FACT_SOURCES),
  /** The record's id; for a brief or handoff, the book's id. */
  id: uuid,
  briefType: z.enum(BRIEF_TYPES).nullable().optional(),
  quote: z.string().max(FACT_LIMITS.quote).nullable().optional(),
});

export const factInput = z.strictObject({
  kind: z.enum(FACT_KINDS),
  /** Null: about the client, not one book. */
  bookId: uuid.nullable(),
  text: z.string().trim().min(1).max(FACT_LIMITS.text),
  happenedOn: z.iso.date().nullable().optional(),
  /** The fact this one takes the place of. */
  replaces: uuid.nullable().optional(),
});
type FactInput = z.infer<typeof factInput>;

type Found = { ok: true; source: FactSource } | { ok: false; error: string };

/** Finds the record a fact is said to come from, on this client only. */
export async function resolveSource(db: Db, clientId: string, ref: z.infer<typeof factSourceRef>): Promise<Found> {
  const on = (at: Date) => formatDate(dateIn(businessTimeZone(), at));
  const quote = ref.quote?.trim();
  const found = (source: Omit<FactSource, "kind" | "id" | "quote">): Found => ({
    ok: true,
    source: { kind: ref.kind, id: ref.id, ...source, ...(quote && sensitiveIn(quote).length === 0 ? { quote } : {}) },
  });
  const missing: Found = { ok: false, error: "The source was not found on this client" };

  switch (ref.kind) {
    case "email": {
      const [mail] = await db.select().from(emails).where(and(eq(emails.id, ref.id), eq(emails.clientId, clientId)));
      if (!mail || mail.heldBack) return missing;
      // Anyone can write from a client's address, and a fact is believed for a long time.
      if (mail.state === "received" && mail.senderVerified !== true) {
        return { ok: false, error: "That email's sender is not verified, so nothing in it is remembered. Ask the PM in your plan." };
      }
      return found({
        label: `${mail.state === "received" ? "Email from the client" : "Email to the client"}, ${on(mail.occurredAt)}`,
        ...(mail.projectId ? { projectId: mail.projectId } : {}),
      });
    }
    case "call": {
      const [call] = await db
        .select()
        .from(agentSessions)
        .where(and(eq(agentSessions.id, ref.id), eq(agentSessions.clientId, clientId), eq(agentSessions.mode, "phone")));
      if (!call) return missing;
      return found({ label: `June’s ${FLOW_LABELS[call.flow].toLowerCase()}, ${on(call.createdAt)}`, projectId: call.projectId });
    }
    case "team_note": {
      const [logged] = await db
        .select({ entry: timelineEntries, by: staffUsers.name })
        .from(timelineEntries)
        .innerJoin(projects, eq(timelineEntries.projectId, projects.id))
        .innerJoin(staffUsers, eq(timelineEntries.recordedByStaffId, staffUsers.id))
        .where(
          and(eq(timelineEntries.id, ref.id), eq(projects.clientId, clientId), ne(timelineEntries.kind, "record_change")),
        );
      if (logged) {
        return found({
          label: `${logged.by}’s ${logged.entry.kind} log, ${on(logged.entry.occurredAt)}`,
          projectId: logged.entry.projectId,
        });
      }
      const [note] = await db
        .select({ note: leadNotes, by: staffUsers.name })
        .from(leadNotes)
        .innerJoin(staffUsers, eq(leadNotes.authorId, staffUsers.id))
        .where(and(eq(leadNotes.id, ref.id), eq(leadNotes.clientId, clientId), isNull(leadNotes.deletedAt)));
      return note ? found({ label: `${note.by}’s note, ${on(note.note.createdAt)}` }) : missing;
    }
    case "comment": {
      const [comment] = await db
        .select({ comment: comments, by: staffUsers.name, card: tasks.title, projectId: projects.id })
        .from(comments)
        .innerJoin(tasks, eq(comments.taskId, tasks.id))
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .innerJoin(staffUsers, eq(comments.authorId, staffUsers.id))
        .where(and(eq(comments.id, ref.id), eq(projects.clientId, clientId), isNull(comments.deletedAt)));
      if (!comment) return missing;
      return found({
        label: `${comment.by} on “${comment.card}”, ${on(comment.comment.createdAt)}`,
        projectId: comment.projectId,
        taskId: comment.comment.taskId,
      });
    }
    case "brief": {
      if (!ref.briefType) return { ok: false, error: "Say which brief: give briefType" };
      const [brief] = await db
        .select({ id: briefs.id })
        .from(briefs)
        .innerJoin(projects, eq(briefs.projectId, projects.id))
        .where(and(eq(briefs.projectId, ref.id), eq(briefs.type, ref.briefType), eq(projects.clientId, clientId)));
      return brief ? found({ label: BRIEF_TYPE_LABELS[ref.briefType], projectId: ref.id, briefType: ref.briefType }) : missing;
    }
    case "handoff": {
      const [handoff] = await db
        .select({ id: handoffs.projectId })
        .from(handoffs)
        .innerJoin(projects, eq(handoffs.projectId, projects.id))
        .where(and(eq(handoffs.projectId, ref.id), eq(projects.clientId, clientId)));
      return handoff ? found({ label: "Sales handoff", projectId: ref.id }) : missing;
    }
    case "answer": {
      const [answer] = await db
        .select({ q: clientQuestions, by: staffUsers.name })
        .from(clientQuestions)
        .innerJoin(staffUsers, eq(clientQuestions.closedById, staffUsers.id))
        .where(and(eq(clientQuestions.id, ref.id), eq(clientQuestions.clientId, clientId), eq(clientQuestions.outcome, "answered")));
      return answer ? found({ label: `${answer.by}’s answer, ${on(answer.q.closedAt!)}` }) : missing;
    }
    case "decision": {
      const [decision] = await db
        .select({ proposal: agentProposals, by: staffUsers.name })
        .from(agentProposals)
        .innerJoin(projects, eq(agentProposals.projectId, projects.id))
        .innerJoin(staffUsers, eq(agentProposals.decidedById, staffUsers.id))
        .where(and(eq(agentProposals.id, ref.id), eq(projects.clientId, clientId)));
      return decision
        ? found({
            label: `${decision.by} ${decision.proposal.status} a suggestion, ${on(decision.proposal.decidedAt!)}`,
            projectId: decision.proposal.projectId,
          })
        : missing;
    }
  }
}

const same = (a: string, b: string) => {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return plain(a) === plain(b);
};

const current = (clientId: string) => and(eq(clientFacts.clientId, clientId), isNull(clientFacts.endedAt));

/** What holds now, newest first. */
export async function listFacts(db: Db, clientId: string): Promise<FactDto[]> {
  const rows = await db
    .select({ fact: clientFacts, by: staffUsers.name })
    .from(clientFacts)
    .leftJoin(staffUsers, eq(clientFacts.confirmedById, staffUsers.id))
    .where(current(clientId))
    .orderBy(desc(clientFacts.createdAt), clientFacts.id)
    .limit(FACT_LIMITS.perClient);
  return rows.map(({ fact, by }) => ({
    id: fact.id,
    kind: fact.kind,
    text: fact.text,
    bookId: fact.projectId,
    on: fact.happenedOn ?? dateIn(businessTimeZone(), fact.createdAt),
    sources: fact.sources,
    confirmedBy: by,
  }));
}

/** What an AI is shown of the memory: the facts, how sure they are, and where each came from. */
export const factsForAi = (facts: FactDto[]) =>
  facts.map((f) => ({
    id: f.id,
    kind: f.kind,
    bookId: f.bookId,
    text: f.text,
    on: f.on,
    confirmedByAPerson: f.confirmedBy !== null,
    from: f.sources.map((s) => s.label).join("; "),
  }));

/** What no longer holds, newest first, and what took its place. */
export async function pastFacts(db: Db, clientId: string, limit = 40) {
  const rows = await db
    .select({ fact: clientFacts, by: staffUsers.name })
    .from(clientFacts)
    .leftJoin(staffUsers, eq(clientFacts.endedById, staffUsers.id))
    .where(and(eq(clientFacts.clientId, clientId), isNotNull(clientFacts.endedAt)))
    .orderBy(desc(clientFacts.endedAt))
    .limit(limit);
  const nextIds = rows.flatMap((r) => (r.fact.replacedById ? [r.fact.replacedById] : []));
  const next = nextIds.length
    ? await db.select({ id: clientFacts.id, text: clientFacts.text }).from(clientFacts).where(inArray(clientFacts.id, nextIds))
    : [];
  const textOf = new Map(next.map((n) => [n.id, n.text]));
  return rows.map(({ fact, by }) => ({
    kind: fact.kind,
    bookId: fact.projectId,
    text: fact.text,
    from: fact.sources.map((s) => s.label).join("; "),
    heldUntil: fact.endedAt!.toISOString(),
    endedBy: by,
    reason: fact.endedReason,
    replacedBy: fact.replacedById ? textOf.get(fact.replacedById) ?? null : null,
  }));
}

export type RememberResult =
  | { ok: true; id: string; text: string; note?: string }
  | { ok: false; text: string; error: string };

/**
 * Writes facts down. `staffId` is the person saying so, or null for the agent itself. What the
 * agent would replace that a person confirmed stays, beside the new one.
 */
export async function rememberFacts(
  db: Db,
  clientId: string,
  items: { fact: FactInput; source: FactSource }[],
  by: { staffId: string | null; confirmed: boolean },
  now: Date,
): Promise<RememberResult[]> {
  return db.transaction(async (tx) => {
    // One writer at a time for a client, so the same fact is not written twice.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`facts:${clientId}`}))`);
    const books = new Set(
      (await tx.select({ id: projects.id }).from(projects).where(eq(projects.clientId, clientId))).map((b) => b.id),
    );
    const known = await tx.select().from(clientFacts).where(eq(clientFacts.clientId, clientId));
    const results: RememberResult[] = [];
    for (const { fact, source } of items) {
      const refuse = (error: string) => results.push({ ok: false, text: fact.text, error });
      if (fact.bookId && !books.has(fact.bookId)) {
        refuse("That is not one of this client's books");
        continue;
      }
      if (sensitiveIn(fact.text).length > 0) {
        refuse("It reads like private details, which are never kept");
        continue;
      }
      const holding = known.filter((k) => !k.endedAt);
      const old = fact.replaces ? holding.find((k) => k.id === fact.replaces) : undefined;
      if (fact.replaces && !old) {
        refuse("The fact it replaces is not a current one");
        continue;
      }
      const twin = holding.find((k) => k.projectId === fact.bookId && same(k.text, fact.text));
      if (twin) {
        refuse("Already known");
        continue;
      }
      if (!by.staffId && known.some((k) => k.endedById && !k.replacedById && same(k.text, fact.text))) {
        refuse("A person removed that, so it is not kept again");
        continue;
      }
      if (!old && holding.length >= FACT_LIMITS.perClient) {
        refuse("The memory of this client is full. End what no longer matters first");
        continue;
      }
      const [made] = await tx
        .insert(clientFacts)
        .values({
          clientId,
          projectId: fact.bookId,
          kind: fact.kind,
          text: fact.text,
          sources: [source],
          happenedOn: fact.happenedOn ?? null,
          recordedById: by.staffId,
          ...(by.staffId && by.confirmed ? { confirmedById: by.staffId, confirmedAt: now } : {}),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      known.push(made);
      if (old && !by.staffId && old.confirmedAt) {
        results.push({
          ok: true,
          id: made.id,
          text: made.text,
          note: "Kept beside the old one, which a person confirmed. Ask the PM in your plan which one holds.",
        });
        continue;
      }
      if (old) {
        const ended = { endedAt: now, endedById: by.staffId, replacedById: made.id, updatedAt: now };
        await tx.update(clientFacts).set(ended).where(eq(clientFacts.id, old.id));
        Object.assign(old, ended);
      }
      results.push({ ok: true, id: made.id, text: made.text });
    }
    return results;
  });
}

/** Ends a fact that no longer holds: a promise kept, a risk gone, or one a person says is wrong. */
export async function endFact(
  db: Db,
  clientId: string,
  factId: string,
  by: { staffId: string | null; reason: string },
  now: Date,
) {
  if (!uuid.safeParse(factId).success) return { ok: false as const, error: "That fact was not found" };
  const [fact] = await db.select().from(clientFacts).where(and(current(clientId), eq(clientFacts.id, factId))).for("update");
  if (!fact) return { ok: false as const, error: "That fact was not found" };
  // Seeing that the client has done what they said undoes nothing a person confirmed, and June
  // would otherwise go on asking for it.
  if (!by.staffId && fact.confirmedAt && fact.kind !== "client_task") {
    return { ok: false as const, error: "A person confirmed that, so only a person ends it. Ask the PM in your plan." };
  }
  const reason = sensitiveIn(by.reason).length > 0 ? null : by.reason.slice(0, FACT_LIMITS.text);
  await db
    .update(clientFacts)
    .set({ endedAt: now, endedById: by.staffId, endedReason: reason, updatedAt: now })
    .where(eq(clientFacts.id, fact.id));
  return { ok: true as const, text: fact.text };
}

export async function confirmFact(db: Db, clientId: string, factId: string, staffId: string, now: Date) {
  if (!uuid.safeParse(factId).success) return { ok: false as const, error: "That fact was not found" };
  const [fact] = await db
    .update(clientFacts)
    .set({ confirmedById: staffId, confirmedAt: now, updatedAt: now })
    .where(and(current(clientId), eq(clientFacts.id, factId)))
    .returning({ text: clientFacts.text });
  return fact ? { ok: true as const, text: fact.text } : { ok: false as const, error: "That fact was not found" };
}

/**
 * When a person deletes or corrects what a fact came from, the fact goes with it, unless a
 * person had confirmed the fact itself.
 */
export async function endFactsFrom(db: Db, recordId: string, reason: string, now = new Date()) {
  await db
    .update(clientFacts)
    .set({ endedAt: now, endedReason: reason, updatedAt: now })
    .where(
      and(
        isNull(clientFacts.endedAt),
        isNull(clientFacts.confirmedAt),
        sql`${clientFacts.sources} @> ${JSON.stringify([{ id: recordId }])}::jsonb`,
      ),
    );
}

/** What is remembered from one record and no person has confirmed. */
export async function factsFrom(db: Db, recordId: string) {
  return db
    .select({ id: clientFacts.id, text: clientFacts.text })
    .from(clientFacts)
    .where(
      and(
        isNull(clientFacts.endedAt),
        isNull(clientFacts.confirmedAt),
        sql`${clientFacts.sources} @> ${JSON.stringify([{ id: recordId }])}::jsonb`,
      ),
    )
    .orderBy(clientFacts.createdAt);
}

/** A record was put right by a newer one, which is now what these facts rest on. */
export async function moveFacts(db: Db, factIds: string[], source: FactSource, now: Date) {
  if (factIds.length === 0) return;
  await db.update(clientFacts).set({ sources: [source], updatedAt: now }).where(inArray(clientFacts.id, factIds));
}

/** Sources that are the client's own words, or a talk with them. The rest is ours, and stays inside. */
const FROM_CLIENT: readonly FactSource["kind"][] = ["email", "call", "brief"];

/**
 * Of these facts, the ones the client knows of already. A comment counts only if a call or message
 * with them was logged from it: any other comment is the team talking among themselves. The value
 * is who on the team spoke with them, when that is how it was settled.
 */
async function knownToClient(db: Db, facts: { id: string; sources: FactSource[] }[]) {
  const commentIds = facts.flatMap((f) => f.sources.filter((s) => s.kind === "comment").map((s) => s.id));
  const reported = commentIds.length
    ? await db
        .select({ id: comments.id, by: staffUsers.name })
        .from(aiActions)
        .innerJoin(comments, sql`${comments.id}::text = ${aiActions.payload}->>'commentId'`)
        .innerJoin(staffUsers, eq(comments.authorId, staffUsers.id))
        .where(
          and(
            sql`${aiActions.payload}->>'type' = 'log_call'`,
            inArray(comments.id, commentIds),
            isNull(comments.deletedAt),
          ),
        )
    : [];
  const spokeWith = new Map(reported.map((r) => [r.id, r.by]));
  const known = new Map<string, string | null>();
  for (const { id, sources } of facts) {
    // One inside source is enough to keep it inside.
    if (!sources.every((s) => FROM_CLIENT.includes(s.kind) || spokeWith.has(s.id))) continue;
    known.set(id, sources.map((s) => spokeWith.get(s.id)).find(Boolean) ?? null);
  }
  return known;
}

export type Agreement = { what: string; on: string; with: string | null };

/**
 * What was settled with the client about this book, or about them, and a person has confirmed, and
 * apart from it what the client said they would send or do. For June.
 */
export async function agreementsForJune(db: Db, clientId: string, projectId: string) {
  const facts = (await listFacts(db, clientId)).filter(
    (f) => f.confirmedBy !== null && (f.bookId === null || f.bookId === projectId),
  );
  const known = await knownToClient(db, facts);
  const told = (theirs: boolean): Agreement[] =>
    facts
      .filter((f) => (f.kind === "client_task") === theirs)
      .flatMap((f) => {
        const what = known.has(f.id) ? agreementForJune(f.kind, f.text) : null;
        return what ? [{ what, on: f.on, with: known.get(f.id) ?? null }] : [];
      })
      .sort((a, b) => b.on.localeCompare(a.on))
      .slice(0, FACT_LIMITS.toldToJune);
  return { agreed: told(false), clientToDo: told(true) };
}

/** The facts June may use once they are confirmed, so whoever confirms one can see that. */
export async function openToJune(db: Db, facts: FactDto[]): Promise<string[]> {
  const known = await knownToClient(db, facts);
  return facts
    .filter((f) => juneMayUse(f.kind, f.text) && (f.kind === "preference" || known.has(f.id)))
    .map((f) => f.id);
}

/** How the client likes to work, once a person has confirmed it. */
export async function confirmedPreferences(db: Db, clientId: string): Promise<string[]> {
  const kind: FactKind = "preference";
  const rows = await db
    .select({ text: clientFacts.text })
    .from(clientFacts)
    .where(and(current(clientId), eq(clientFacts.kind, kind), isNotNull(clientFacts.confirmedAt)))
    .orderBy(desc(clientFacts.confirmedAt));
  return rows.map((r) => r.text);
}
