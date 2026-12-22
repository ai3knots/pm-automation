// Nudges for things that have waited too long: forms the client has not sent back,
// work waiting on the client, and work waiting for the PM's review. A nudge is a card
// for the right person, with an email to the client drafted for them to approve. A
// nudge that goes unanswered for as long again is escalated to the PM and the AM.
//
// Nothing here emails or rings anyone. The CRM raises cards and drafts; people decide.
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../db/client";
import {
  briefs,
  clients,
  projects,
  reminders,
  scheduledCalls,
  tasks,
} from "../db/schema";
import { dateIn, formatDate } from "../lib/dates";
import { FORM_CARD_TYPES, FORM_WORK_NAMES } from "../lib/handoff";
import { spokenTitle } from "../lib/domain";
import { BRIEF_TYPE_LABELS, type BriefType } from "../lib/intake";
import {
  type BusinessHours,
  inBusinessHours,
  parseBusinessHours,
  REMINDER_LABELS,
  REMINDER_LIMITS,
  type ReminderKind,
  reminderLevel,
} from "../lib/reminders";
import { sensitiveIn } from "../lib/screen";
import { addSystemProposal } from "./agent/proposals";
import { autonomyFor } from "./ai/autopilot";
import { asClientWork } from "./client-tasks";
import { formLink } from "./forms";
import { FORM_TITLES } from "./forms/send";
import { nextBusinessDayWindow } from "./scheduled-calls";
import { addSystemCard, projectPeople } from "./system-cards";
import { businessTimeZone } from "./time-zone";

type Env = Record<string, string | undefined>;

export type RaisedReminder = {
  kind: ReminderKind;
  level: 1 | 2;
  projectId: string;
  bookTitle: string;
  cardId: string;
  draft: boolean;
};

export type Waiting = {
  kind: ReminderKind;
  /** What the dedupe key is about: a task, or a project for forms. */
  subjectId: string;
  /** The day the waiting began, YYYY-MM-DD. */
  since: string;
  projectId: string;
  bookTitle: string;
  /** What is waiting, as a short phrase. */
  what: string;
  client: { name: string; email: string | null };
  /** The email to the client, if there is one to draft. */
  email?: { subject: string; text: string };
};

const FOOTER = "\n\nMarketing & Publishing House";

function formsEmail(w: { name: string; book: string; forms: { type: BriefType; link: string }[] }) {
  const list = w.forms.map((f) => `${FORM_TITLES[f.type]}\n${f.link}`).join("\n\n");
  return {
    subject: `A quick reminder: your forms for ${w.book}`,
    text: `Hello ${w.name},

A quick note about "${w.book}". We have not received these forms yet:

${list}

They tell our team what you want, so they help us keep things moving. Each link already has your email address filled in. If something is unclear, or you would like to talk it through, just reply to this email.${FOOTER}`,
  };
}

function waitingEmail(w: { name: string; book: string; title: string; sent: boolean; nextStep: string | null }) {
  const ask = w.sent
    ? `Your ${w.title} is ready for you to look at. Could you let us know whether you would like to approve it, or ask for changes?`
    : w.nextStep
      ? `For your ${w.title}, we need something from you: ${w.nextStep}`
      : `For your ${w.title}, we need something from you. Reply to this email and we will tell you exactly what.`;
  return {
    subject: `${w.sent ? "Your" : "Waiting on you:"} ${w.title} for ${w.book}`,
    text: `Hello ${w.name},

A quick note about "${w.book}".

${ask}

If you have any questions, or would rather talk it over, just reply to this email.${FOOTER}`,
  };
}

/** Everything that is waiting, with the day it began. Only projects still under way. */
async function whatIsWaiting(db: Db, timeZone: string, env: Env): Promise<Waiting[]> {
  const found: Waiting[] = [];

  // Forms emailed and not sent back. One reminder per project, from the oldest.
  const sent = await db
    .select({
      projectId: projects.id,
      bookTitle: projects.bookTitle,
      type: briefs.type,
      sentOn: briefs.sentOn,
      name: clients.name,
      email: clients.email,
    })
    .from(briefs)
    .innerJoin(projects, eq(briefs.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(eq(briefs.status, "sent"), isNotNull(briefs.sentOn), eq(projects.state, "active")));
  const byProject = Map.groupBy(sent, (row) => row.projectId);
  for (const [projectId, rows] of byProject) {
    const first = rows[0];
    const since = rows.map((r) => r.sentOn!).sort()[0];
    const forms = rows.flatMap(({ type }) => {
      const link = first.email ? formLink(type, first.email, env) : null;
      return link ? [{ type, link }] : [];
    });
    found.push({
      kind: "forms_unreturned",
      subjectId: projectId,
      since,
      projectId,
      bookTitle: first.bookTitle,
      what: `the ${rows.map((r) => BRIEF_TYPE_LABELS[r.type]).join(", ")} form${rows.length === 1 ? "" : "s"}`,
      client: { name: first.name, email: first.email },
      email:
        first.email && forms.length > 0
          ? formsEmail({ name: first.name, book: first.bookTitle, forms })
          : undefined,
    });
    // Three business days on, June is lined up to ring them about the forms.
    found.push({
      kind: "forms_call",
      subjectId: projectId,
      since,
      projectId,
      bookTitle: first.bookTitle,
      what: `the ${rows.map((r) => BRIEF_TYPE_LABELS[r.type]).join(", ")} form${rows.length === 1 ? "" : "s"}, still not back`,
      client: { name: first.name, email: first.email },
    });
  }

  // A form came back, and the work it starts still has no dates: the PM promised them within a day.
  const back = await db
    .select({
      projectId: projects.id,
      bookTitle: projects.bookTitle,
      type: briefs.type,
      submittedOn: briefs.submittedOn,
      name: clients.name,
      email: clients.email,
    })
    .from(briefs)
    .innerJoin(projects, eq(briefs.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(
      and(
        inArray(briefs.status, ["submitted", "needs_information", "accepted"]),
        isNotNull(briefs.submittedOn),
        eq(projects.state, "active"),
      ),
    );
  for (const row of back) {
    const undated = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, row.projectId),
          inArray(tasks.clientType, FORM_CARD_TYPES[row.type] as never[]),
          isNull(tasks.dueDate),
          isNull(tasks.archivedAt),
          inArray(tasks.stage, ["onboarded", "todo", "in_progress", "review", "revisions"]),
        ),
      )
      .limit(1);
    if (undated.length === 0) continue;
    found.push({
      kind: "dates_unconfirmed",
      subjectId: `${row.projectId}:${row.type}`,
      since: row.submittedOn!,
      projectId: row.projectId,
      bookTitle: row.bookTitle,
      what: `the ${FORM_WORK_NAMES[row.type]} work, whose form came back but which has no dates`,
      client: { name: row.name, email: row.email },
    });
  }

  // Client work waiting on the client, or for the PM's review.
  const work = await db
    .select({ task: tasks, bookTitle: projects.bookTitle, name: clients.name, email: clients.email })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(
      and(
        isNotNull(tasks.clientType),
        inArray(tasks.stage, ["waiting", "review", "ready"]),
        eq(projects.state, "active"),
      ),
    );
  for (const { task, bookTitle, name, email } of work) {
    const item = asClientWork(task);
    const title = spokenTitle(item);
    if (!task.waitingSince) continue;
    if (task.stage === "review") {
      found.push({
        kind: "review_waiting",
        subjectId: task.id,
        since: task.waitingSince,
        projectId: task.projectId,
        bookTitle,
        what: `the ${title}, waiting for internal review`,
        client: { name, email },
      });
    } else if (task.stage === "ready") {
      found.push({
        kind: "ready_unsent",
        subjectId: task.id,
        since: task.waitingSince,
        projectId: task.projectId,
        bookTitle,
        what: `the ${title}, ready for the client but not yet sent`,
        client: { name, email },
      });
    } else {
      found.push({
        kind: "client_waiting",
        subjectId: task.id,
        since: task.waitingSince,
        projectId: task.projectId,
        bookTitle,
        what: `the ${title}`,
        client: { name, email },
        email: email
          ? waitingEmail({
              name,
              book: bookTitle,
              title,
              sent: !item.clientNextStep,
              nextStep: item.clientNextStep,
            })
          : undefined,
      });
    }
  }
  return found;
}

class AlreadyRaised extends Error {}

async function raise(
  db: Db,
  waiting: Waiting,
  level: 1 | 2,
  today: string,
  now: Date,
  env: Env,
  aiAvailable = true,
): Promise<RaisedReminder | null> {
  const key = `${waiting.kind}:${waiting.subjectId}:${waiting.since}:${level}`;
  const [seen] = await db.select({ id: reminders.id }).from(reminders).where(eq(reminders.dedupeKey, key));
  if (seen) return null;

  const { pmId, amId, adminId } = await projectPeople(db, waiting.projectId);
  const fallback = pmId ?? amId ?? adminId;
  // A reminder goes to whoever deals with it: the PM for a review, the AM for the client.
  const looksAfter = waiting.kind === "review_waiting" ? (pmId ?? fallback) : (amId ?? fallback);
  const ownerId = level === 2 ? (pmId ?? fallback) : looksAfter;
  if (!ownerId) return null;

  // When the AI assistant is on for reminder emails it writes this one itself, and sends it
  // or leaves a draft. Otherwise (or while the AI is paused or out of budget) the standard
  // draft is left here, as before.
  const aiWrites =
    aiAvailable &&
    level === 1 &&
    !!waiting.email &&
    !!waiting.client.email &&
    (await autonomyFor(db, "email_nudge", waiting.projectId, env)).mode !== "off";

  const limit = REMINDER_LIMITS[waiting.kind];
  const waited = `since ${formatDate(waiting.since)} (the limit is ${limit} business day${limit === 1 ? "" : "s"})`;
  const label = REMINDER_LABELS[waiting.kind];
  const title =
    level === 2
      ? `Escalation, still ${label.toLowerCase()}: ${waiting.bookTitle}`
      : `${label}: ${waiting.bookTitle}`;

  try {
    return await db.transaction(async (tx) => {
      // A reminder email to approve, for the client waits only. Nothing is sent from here.
      let proposalId: string | null = null;
      let note = "";
      if (aiWrites) {
        note = "The AI assistant is writing a reminder email for the client. It will send it, or leave a draft for you to approve.";
      } else if (level === 1 && waiting.email && waiting.client.email) {
        if (sensitiveIn(`${waiting.email.subject}\n${waiting.email.text}`).length > 0) {
          note = "No email was drafted: it would have read like sensitive details.";
        } else {
          proposalId = await addSystemProposal(
            tx,
            waiting.projectId,
            {
              kind: "email_draft",
              to: waiting.client.email,
              subject: waiting.email.subject,
              text: waiting.email.text,
              reason: `${label}, ${waited}.`,
            },
            now,
          );
          note = "A reminder email for the client is waiting for approval on the client’s page.";
        }
      }
      const cardId = await addSystemCard(
        tx,
        {
          projectId: waiting.projectId,
          title,
          description: [
            `${waiting.what}: waiting ${waited}.`,
            level === 2
              ? "It was reminded about earlier and has not moved. This goes to the PM and the AM."
              : "This is an automatic reminder.",
            note,
          ]
            .filter(Boolean)
            .join("\n"),
          ownerId,
          memberIds: level === 2 ? [pmId, amId].filter((id): id is string => !!id) : [],
          priority: level === 2 ? "high" : "medium",
          dueDate: today,
        },
        now,
      );
      // A held call to chase the forms. A person approves it, and only the call hours are used.
      if (waiting.kind === "forms_call") {
        const [owner] = await tx
          .select({ zone: clients.timeZone })
          .from(projects)
          .innerJoin(clients, eq(projects.clientId, clients.id))
          .where(eq(projects.id, waiting.projectId));
        const window = nextBusinessDayWindow(now, owner?.zone || businessTimeZone(), env);
        if (window) {
          await tx
            .insert(scheduledCalls)
            .values({
              projectId: waiting.projectId,
              flow: "brief_gathering",
              state: "held",
              earliestAt: window.earliestAt,
              latestAt: window.latestAt,
              reason: `Forms not back after ${REMINDER_LIMITS.forms_call} business days: ${waiting.what}`,
              createdAt: now,
            })
            .onConflictDoNothing();
        }
      }
      const made = await tx
        .insert(reminders)
        .values({
          dedupeKey: key,
          kind: waiting.kind,
          level,
          projectId: waiting.projectId,
          cardId,
          proposalId,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: reminders.id });
      if (made.length === 0) throw new AlreadyRaised();
      return {
        kind: waiting.kind,
        level,
        projectId: waiting.projectId,
        bookTitle: waiting.bookTitle,
        cardId,
        draft: proposalId !== null,
      };
    });
  } catch (error) {
    if (error instanceof AlreadyRaised) return null;
    throw error;
  }
}

export type ReminderOptions = {
  now?: Date;
  env?: Env;
  /** Skip the business-hours check, for a person running it by hand. */
  anyTime?: boolean;
  /** False while the AI cannot write (paused after errors, or the day's budget is used). */
  aiAvailable?: boolean;
};

/** Raises whatever reminders are due. Safe to run as often as you like. */
export async function runReminders(
  db: Db,
  { now = new Date(), env = process.env, anyTime = false, aiAvailable = true }: ReminderOptions = {},
): Promise<RaisedReminder[]> {
  const timeZone = businessTimeZone();
  const hours: BusinessHours = parseBusinessHours(env.BUSINESS_HOURS || undefined);
  if (!anyTime && !inBusinessHours(now, timeZone, hours)) return [];
  const today = dateIn(timeZone, now);

  const raised: RaisedReminder[] = [];
  for (const waiting of await whatIsWaiting(db, timeZone, env)) {
    const level = reminderLevel(waiting.kind, waiting.since, today);
    if (level === 0) continue;
    // Both the nudge and, once it has stood twice as long, the escalation.
    for (const step of level === 2 ? ([1, 2] as const) : ([1] as const)) {
      const made = await raise(db, waiting, step, today, now, env, aiAvailable);
      if (made) raised.push(made);
    }
  }
  return raised;
}

/** The standard reminder behind a reminder the AI writes, with the links it must keep. */
export async function reminderTemplate(db: Db, kind: ReminderKind, subjectId: string, env: Env = process.env) {
  const all = await whatIsWaiting(db, businessTimeZone(), env);
  return all.find((w) => w.kind === kind && w.subjectId === subjectId);
}
