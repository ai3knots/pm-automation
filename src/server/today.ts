// One person's clients, and what each is waiting on them for. The Today page shows it and the
// chat there starts from it.
import { and, count, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import { agentProposals, clientAgentState, clientQuestions, clients, concerns, emails, projects, scheduledCalls } from "../db/schema";
import { dateIn } from "../lib/dates";
import type { StaffDto } from "../lib/domain";
import { type Actor, can } from "../lib/rbac";
import { managesAccounts } from "../lib/roles";
import type { TodayClient, TodayDto } from "../lib/today";
import { visibleLeadsWhere } from "./access";
import { businessTimeZone } from "./time-zone";

export type ClientToday = TodayClient & {
  /** The agent's own words on where the client stands. */
  summary: string;
};

/** Account management starts on Today. Everyone else has My work, with their own cards. */
export const seesToday = (staff: Actor) => managesAccounts(staff.role) && can(staff, "client_comms.read");

/** Major concerns and late steps first, then what the client is waiting for, then the rest. */
function urgency({ waiting, steps, concerns: open }: ClientToday) {
  if (open.length > 0) return -1;
  if (steps.some((s) => s.overdue)) return 0;
  if (waiting.questions + waiting.emails + waiting.calls + waiting.unfiled > 0) return 1;
  if (steps.length > 0) return 2;
  return waiting.suggestions > 0 ? 3 : 4;
}
const total = ({ waiting }: ClientToday) => Object.values(waiting).reduce((sum, n) => sum + n, 0);

/** Every client this person may read, with a book under way. Most urgent first. */
export async function clientsToday(db: Db, who: Actor | StaffDto, now = new Date()): Promise<ClientToday[]> {
  const rows = await db
    .select({ id: clients.id, name: clients.name, bookId: projects.id, bookTitle: projects.bookTitle, stage: projects.stage })
    .from(clients)
    .innerJoin(projects, eq(projects.clientId, clients.id))
    .where(
      and(
        inArray(projects.state, ["active", "on_hold"]),
        isNull(projects.archivedAt),
        await visibleLeadsWhere(db, who, "client_comms.read"),
      ),
    )
    .orderBy(clients.name, projects.createdAt);
  if (rows.length === 0) return [];
  const byClient = Map.groupBy(rows, (r) => r.id);
  const ids = [...byClient.keys()];
  const clientOf = new Map(rows.map((r) => [r.bookId, r.id]));
  const bookIds = [...clientOf.keys()];

  const [questions, unfiled, held, proposals, states, major] = await Promise.all([
    db
      .select({ clientId: clientQuestions.clientId, n: count() })
      .from(clientQuestions)
      .where(and(inArray(clientQuestions.clientId, ids), isNull(clientQuestions.closedAt)))
      .groupBy(clientQuestions.clientId),
    db
      .select({ clientId: emails.clientId, n: count() })
      .from(emails)
      .where(and(inArray(emails.clientId, ids), eq(emails.state, "received"), isNull(emails.projectId)))
      .groupBy(emails.clientId),
    db
      .select({ bookId: scheduledCalls.projectId, n: count() })
      .from(scheduledCalls)
      .where(and(inArray(scheduledCalls.projectId, bookIds), eq(scheduledCalls.state, "held")))
      .groupBy(scheduledCalls.projectId),
    db
      .select({ bookId: agentProposals.projectId, payload: agentProposals.payload })
      .from(agentProposals)
      .where(and(inArray(agentProposals.projectId, bookIds), eq(agentProposals.status, "pending"))),
    db.select().from(clientAgentState).where(inArray(clientAgentState.clientId, ids)),
    db
      .select({ id: concerns.id, projectId: concerns.projectId, summary: concerns.summary })
      .from(concerns)
      .where(and(inArray(concerns.projectId, bookIds), eq(concerns.status, "open"), eq(concerns.severity, "major")))
      .orderBy(concerns.createdAt),
  ]);
  const today = dateIn(businessTimeZone(), now);
  const of = (list: { clientId: string | null; n: number }[], id: string) => list.find((r) => r.clientId === id)?.n ?? 0;

  return [...byClient].map(([id, books]): ClientToday => {
    const state = states.find((s) => s.clientId === id);
    const theirs = proposals.filter((p) => clientOf.get(p.bookId) === id);
    const drafts = theirs.filter((p) => p.payload.kind === "email_draft").length;
    return {
      id,
      name: books[0].name,
      books: books.map((b) => ({ id: b.bookId, bookTitle: b.bookTitle, stage: b.stage })),
      concerns: major.filter((c) => clientOf.get(c.projectId) === id),
      waiting: {
        questions: of(questions, id),
        emails: drafts,
        calls: held.filter((c) => clientOf.get(c.bookId) === id).reduce((sum, c) => sum + c.n, 0),
        unfiled: of(unfiled, id),
        suggestions: theirs.length - drafts,
      },
      steps: (state?.steps ?? [])
        .flatMap((s) => (s.who === "pm" && !s.done && s.due && s.due <= today ? [{ id: s.id, what: s.what, due: s.due, overdue: s.due < today }] : []))
        .sort((a, b) => a.due.localeCompare(b.due)),
      summary: state?.summary ?? "",
    };
  }).sort((a, b) => urgency(a) - urgency(b) || total(b) - total(a) || a.name.localeCompare(b.name));
}

export async function getToday(db: Db, who: Actor | StaffDto, now = new Date()): Promise<TodayDto> {
  const all = await clientsToday(db, who, now);
  const waiting = all.filter((c) => urgency(c) < 4);
  return {
    clients: waiting.map(({ id, name, books, concerns: open, waiting: counts, steps }) => ({ id, name, books, concerns: open, waiting: counts, steps })),
    quiet: all.length - waiting.length,
  };
}
