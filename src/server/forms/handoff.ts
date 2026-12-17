// A submitted sales handoff form becomes the client, project, purchase, briefs,
// handoff record and first tasks, and the client is emailed their forms.
//
// The form is public, so it counts only when Google vouches for who sent it and
// that person is staff who work leads. Anything else waits for a person.
import { and, asc, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  clients,
  handoffResponses,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { PLAN_CATALOG, PLAN_CODES } from "../../lib/catalog";
import { dateIn } from "../../lib/dates";
import type { StaffDto } from "../../lib/domain";
import { MANUSCRIPT_STATUS_LABELS, MANUSCRIPT_STATUSES } from "../../lib/intake";
import type { Actor } from "../../lib/rbac";
import { ADMIN_ROLES, isFrontSales, worksLeads } from "../../lib/roles";
import { holdsSecret } from "../../lib/screen";
import { saveBrief } from "../briefs";
import { AppError } from "../errors";
import { saveHandoff } from "../handoff";
import { closeLead, createLead, updateLead } from "../leads";
import type { Mailbox } from "../mail";
import { addPlan } from "../plans";
import { createProject } from "../projects";
import { createTask } from "../tasks";
import { businessTimeZone } from "../time-zone";
import { parseId } from "../validation";
import { type Answered, answerTo } from "./answers";
import type { FormQuestion, FormReply, FormSource } from "./google";
import { type SendResult, sendFormLinks } from "./send";

type Env = Record<string, string | undefined>;
type Options = { mailbox?: Mailbox; env?: Env; now?: Date };

export type HandoffResult =
  | { state: "created"; id: string; projectId: string; bookTitle: string; notes: string[]; email: SendResult }
  | { state: "held"; id: string; reason: string }
  | { state: "changed"; id: string; projectId: string };

const REMOVED = "[Removed: it reads like a password or ID number]";
const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A local date and time, such as "2026-12-15 14:30", as the moment it is there. */
export function momentIn(local: string, timeZone: string) {
  const parts = local.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/);
  if (!parts) return null;
  const [year, month, day, hour, minute] = parts.slice(1).map(Number);
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const shownAt = (time: number) => {
    const p = Object.fromEntries(clock.formatToParts(time).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  };
  let time = wanted - (shownAt(wanted) - wanted);
  // Once more, in case the first guess fell across a clock change.
  time -= shownAt(time) - wanted;
  return new Date(time);
}

/** "America/Chicago (Central)" to "America/Chicago". Null if it is not a time zone. */
function zoneFrom(text: string | undefined) {
  const name = text?.replace(/\s*\(.*\)\s*$/, "").trim();
  if (!name) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return name;
  } catch {
    return null;
  }
}

/** One item a line. "None" is an answer: an empty list. */
function items(text: string | undefined) {
  if (!text) return undefined;
  if (/^(none|n\/a|no)\.?$/i.test(text.trim())) return [];
  return text.split("\n").map((line) => line.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean);
}

function daysFrom(now: Date, days: number) {
  return dateIn(businessTimeZone(), new Date(now.getTime() + days * 86_400_000));
}

async function staffByEmail(db: Db, email: string | undefined): Promise<StaffDto | undefined> {
  const address = email?.trim().toLowerCase();
  if (!address) return undefined;
  const [found] = await db
    .select({ id: staffUsers.id, name: staffUsers.name, email: staffUsers.email, role: staffUsers.role, isActive: staffUsers.isActive })
    .from(staffUsers)
    .where(and(sql`lower(${staffUsers.email}) = ${address}`, eq(staffUsers.isActive, true)));
  return found;
}

/** Creates everything a handoff describes. All of it, or none. */
async function create(db: Db, sender: StaffDto, answers: Answered[], env: Env, now: Date) {
  const one = (title: string) => answerTo(answers, title).join(", ").trim() || undefined;
  const name = one("Client Name");
  const email = one("Client Email")?.toLowerCase();
  const bookTitle = one("Book Title");
  if (!name || !email || !bookTitle) {
    throw new AppError(400, "The client's name, email and book title are all needed");
  }
  const notes: string[] = [];

  // The handoff form is front sales' way to record a paid sale, so what it creates
  // is allowed here and recorded under the sender's own name.
  const acting: Actor = {
    id: sender.id,
    name: sender.name,
    email: sender.email,
    role: "project_manager_sales",
    isActive: true,
    department: null,
    managedDepartments: [],
    reportsToId: null,
    bypassIpAllowlist: false,
    roles: [],
    permissions: {
      "leads.read": "all",
      "leads.write": "all",
      "client_comms.read": "all",
      "client_comms.write": "all",
      "projects.read": "all",
      "projects.write": "all",
      "projects.financials.read": "all",
      "projects.team.assign": "all",
      "projects.review": "all",
      "tasks.read": "all",
      "tasks.create": "all",
      "tasks.manage": "all",
      "tasks.work": "all",
    },
    traits: {
      isSystemAdmin: false,
      canBePm: true,
      canBeAm: true,
      inProductionPool: false,
      bypassIpAllowlist: false,
    },
  };

  const zoneText = one("Client Time Zone");
  const timeZone = zoneFrom(zoneText);
  if (zoneText && !timeZone) notes.push(`Time zone not understood: ${zoneText}`);
  const contact = {
    phone: one("Client Phone"),
    preferredChannel: one("Preferred Communication"),
    timeZone: timeZone ?? undefined,
  };

  const [existing] = await db.select().from(clients).where(sql`lower(${clients.email}) = ${email}`);
  let clientId: string;
  if (!existing) {
    const lead = await createLead(db, acting, {
      name,
      email,
      ...contact,
      paid: true,
      ownerId: isFrontSales(sender.role) ? sender.id : null,
    });
    clientId = lead.id;
  } else {
    clientId = existing.id;
    const books = await db
      .select({ title: projects.bookTitle })
      .from(projects)
      .where(eq(projects.clientId, clientId));
    if (books.some((book) => bare(book.title) === bare(bookTitle))) {
      throw new AppError(409, `This client already has a project called "${bookTitle}"`);
    }
    if (existing.status !== "closed") await closeLead(db, acting, clientId);
    // Fills what is empty. What staff recorded earlier stands.
    const blanks = Object.fromEntries(
      Object.entries(contact).filter(([key, value]) => value && !existing[key as keyof typeof contact]),
    );
    if (Object.keys(blanks).length > 0) await updateLead(db, acting, clientId, blanks);
    notes.push(`Added to a client already on record: ${existing.name}`);
  }

  const pm = await staffByEmail(db, env.HANDOFF_PM);
  const am = await staffByEmail(db, env.HANDOFF_AM);
  if (env.HANDOFF_PM && !pm) notes.push("HANDOFF_PM is not an active staff email");
  if (env.HANDOFF_AM && !am) notes.push("HANDOFF_AM is not an active staff email");

  const project = await createProject(db, acting, {
    clientId,
    bookTitle,
    genre: one("Genre"),
    pmId: pm?.id ?? null,
    amId: am?.id ?? null,
  });

  for (const bought of answerTo(answers, "Package Purchased")) {
    const planCode = PLAN_CODES.find((code) => bare(PLAN_CATALOG[code].name) === bare(bought));
    if (planCode) {
      await addPlan(db, acting, project.id, {
        planCode,
        blockedReason: "Already bought: from the sales handoff form",
      });
    } else notes.push(`Package not in the catalog: ${bought}`);
  }
  for (const extra of answerTo(answers, "Additional services")) {
    if (/^illustration/i.test(extra)) await saveBrief(db, acting, project.id, "illustration", {});
    else notes.push(`Additional service: ${extra}`);
  }
  if (/already received/i.test(one("Cover Form") ?? "")) {
    await saveBrief(db, acting, project.id, "cover_design", { status: "submitted" });
    notes.push("Sales already has the cover questionnaire: add its answers to the brief");
  }

  const manuscript = one("Manuscript Status");
  const local = one("Welcome Call Time");
  const welcomeCall = local && timeZone ? momentIn(local, timeZone) : null;
  if (local && !welcomeCall) notes.push(`Welcome call time to confirm: ${local}`);
  if (!local) notes.push("No welcome call time was given");
  await saveHandoff(db, acting, project.id, {
    manuscriptStatus: MANUSCRIPT_STATUSES.find((s) => MANUSCRIPT_STATUS_LABELS[s] === manuscript),
    clientExpectations: one("Client Expectations"),
    promises: items(one("Promises Made")),
    futureRequirements: items(one("Potential Future")),
    welcomeCallAt: welcomeCall?.toISOString(),
  });

  // Cards go to the PM; until there is one, to an admin.
  const [admin] = await db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(and(inArray(staffUsers.role, [...ADMIN_ROLES]), eq(staffUsers.isActive, true)))
    .orderBy(asc(staffUsers.role))
    .limit(1);
  const ownerId = pm?.id ?? admin?.id ?? sender.id;
  const card = (title: string, description: string, estimatedHours: number, days: number) =>
    createTask(db, acting, project.id, {
      title,
      description,
      estimatedHours,
      priority: "high",
      dueDate: daysFrom(now, days),
      ownerId,
    });
  if (!pm || !am) {
    await card(`Assign the PM and AM: ${bookTitle}`, "The sales handoff does not name them.", 0.25, 0);
  }
  const [{ work }] = await db
    .select({ work: count() })
    .from(tasks)
    .where(and(eq(tasks.projectId, project.id), isNotNull(tasks.clientType)));
  if (work > 0) {
    await card(
      `Set dates for the client work: ${bookTitle}`,
      "Each piece of client work from the plan starts with no date. The welcome call needs dates on the editorial review and the cover.",
      0.25,
      1,
    );
  }
  await card(
    `Review and confirm the sales handoff: ${bookTitle}`,
    ["Check what sales sent, then confirm it on the project's handoff page.", ...notes].join("\n"),
    0.5,
    1,
  );

  await db.insert(timelineEntries).values({
    projectId: project.id,
    occurredAt: now,
    recordedByType: "system",
    kind: "record_change",
    summary: `Created from the sales handoff form sent by ${sender.name}`,
  });
  return { projectId: project.id, bookTitle, notes, acting, ownerId };
}

/** Creates from a stored response, emails the forms, and leaves a card for what follows. */
async function carryOut(
  db: Db,
  rowId: string,
  sender: StaffDto,
  answers: Answered[],
  { mailbox, env = process.env, now = new Date() }: Options,
): Promise<HandoffResult> {
  let made: Awaited<ReturnType<typeof create>>;
  try {
    made = await db.transaction(async (tx) => {
      const created = await create(tx, sender, answers, env, now);
      await tx
        .update(handoffResponses)
        .set({ projectId: created.projectId, held: null, updatedAt: now })
        .where(eq(handoffResponses.id, rowId));
      return created;
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    await db
      .update(handoffResponses)
      .set({ held: error.message, updatedAt: now })
      .where(eq(handoffResponses.id, rowId));
    return { state: "held", id: rowId, reason: error.message };
  }

  // Only once everything is saved: an email cannot be taken back.
  const email = await sendFormLinks(db, mailbox, made.projectId, { automatic: true, env, now });
  const nothingToSend = "held" in email && email.held === "there are no forms to send";
  if (!nothingToSend) {
    const sent = "sent" in email;
    await createTask(db, made.acting, made.projectId, {
      title: sent
        ? `Check the client's forms are back: ${made.bookTitle}`
        : `Send the client their form links: ${made.bookTitle}`,
      description: sent ? "The links were emailed automatically." : `Not emailed: ${email.held}.`,
      estimatedHours: 0.25,
      priority: sent ? "medium" : "high",
      dueDate: daysFrom(now, sent ? 3 : 0),
      ownerId: made.ownerId,
    });
  }
  const { projectId, bookTitle, notes } = made;
  return { state: "created", id: rowId, projectId, bookTitle, notes, email };
}

/** Takes in one handoff submission. Returns null if it has been read already. */
export async function takeHandoff(
  db: Db,
  questions: FormQuestion[],
  reply: FormReply,
  { senderVerified, ...options }: Options & { senderVerified: boolean },
): Promise<HandoffResult | null> {
  const now = options.now ?? new Date();
  const [known] = await db
    .select()
    .from(handoffResponses)
    .where(eq(handoffResponses.responseId, reply.id));
  if (known && known.submittedAt >= reply.submittedAt) return null;

  const answers = questions.flatMap((question) => {
    const values = reply.answers[question.id];
    if (!values?.length) return [];
    // This form asks for no secrets, so one typed into it is not kept at all.
    return [{ question: question.title, values: values.map((v) => (holdsSecret(v) ? REMOVED : v)) }];
  });
  const values = {
    submittedAt: reply.submittedAt,
    submittedBy: senderVerified ? (reply.email?.toLowerCase() ?? null) : null,
    answers,
  };
  const [row] = await db
    .insert(handoffResponses)
    .values({ ...values, responseId: reply.id })
    .onConflictDoUpdate({ target: handoffResponses.responseId, set: { ...values, updatedAt: now } })
    .returning();

  if (row.projectId) {
    await db.insert(timelineEntries).values({
      projectId: row.projectId,
      occurredAt: reply.submittedAt,
      recordedByType: "system",
      kind: "record_change",
      summary: "The sales handoff form was changed after this project was created. Check it",
    });
    return { state: "changed", id: row.id, projectId: row.projectId };
  }

  const sender = await staffByEmail(db, values.submittedBy ?? undefined);
  if (!sender || !worksLeads(sender.role)) {
    const reason = !senderVerified
      ? "The form is not set to collect verified email addresses"
      : `${values.submittedBy ?? "The sender"} is not a staff member who works leads`;
    await db
      .update(handoffResponses)
      .set({ held: reason, updatedAt: now })
      .where(eq(handoffResponses.id, row.id));
    return { state: "held", id: row.id, reason };
  }
  return carryOut(db, row.id, sender, answers, options);
}

/** A person vouches for a held submission. */
export async function acceptHandoff(db: Db, rowId: string, byEmail: string, options: Options = {}) {
  const sender = await staffByEmail(db, byEmail);
  if (!sender || !worksLeads(sender.role)) {
    throw new AppError(403, "Say who is accepting it: the email of a staff member who works leads");
  }
  const [row] = await db
    .select()
    .from(handoffResponses)
    .where(eq(handoffResponses.id, parseId(rowId)));
  if (!row) throw new AppError(404, "Handoff submission not found");
  if (row.projectId) throw new AppError(409, "That submission already has its project");
  return carryOut(db, row.id, sender, row.answers, options);
}

export async function checkHandoffs(db: Db, source: FormSource, options: Options = {}) {
  const formId = (options.env ?? process.env).GOOGLE_FORM_HANDOFF_ID;
  if (!formId) return [];
  const replies = await source.replies(formId);
  if (replies.length === 0) return [];
  const questions = await source.questions(formId);
  const senderVerified = await source.verifiesSender(formId);
  const taken: HandoffResult[] = [];
  for (const reply of replies) {
    const result = await takeHandoff(db, questions, reply, { ...options, senderVerified });
    if (result) taken.push(result);
  }
  return taken;
}

export const recentHandoffs = (db: Db, limit = 10) =>
  db.select().from(handoffResponses).orderBy(desc(handoffResponses.submittedAt)).limit(limit);
