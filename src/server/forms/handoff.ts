// A submitted sales handoff form becomes the client, project, purchase, handoff record,
// first tasks. Which brief forms sales sent is recorded, not emailed again.
//
// The form is public, so it counts only when Google vouches for who sent it and
// that person is staff who work leads. Anything else waits for a person.
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  clients,
  erpLinks,
  erpState,
  handoffResponses,
  handoffs,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "../../db/schema";
import { PLAN_CATALOG, PLAN_CODES } from "../../lib/catalog";
import {
  DATE_FLEXIBILITY_LABELS,
  handoffReviewTitle,
  setDatesTitle,
  type InterestLevel,
  PAYMENT_STATUS_LABELS,
  REVISION_TERMS_LABELS,
  RISK_FLAG_LABELS,
  type SalesFormState,
} from "../../lib/handoff";
import type { HeldHandoffDto } from "../../lib/account-work";
import { dateIn } from "../../lib/dates";
import type { StaffDto } from "../../lib/domain";
import { MANUSCRIPT_STATUS_LABELS, MANUSCRIPT_STATUSES } from "../../lib/intake";
import type { Actor } from "../../lib/rbac";
import { ADMIN_ROLES, isFrontSales, worksLeads } from "../../lib/roles";
import { holdsSecret } from "../../lib/screen";
import { AppError } from "../errors";
import { getHandoff, saveHandoff, submitHandoff } from "../handoff";
import { closeLead, createLead, updateLead } from "../leads";
import type { Mailbox } from "../mail";
import { addPlan } from "../plans";
import { createProject, updateProject } from "../projects";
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

/** Why a submission waits where the ERP is where projects start. It is tried again each round. */
const AWAITING_ERP =
  "Their project has not arrived from the ERP yet. This is taken in by itself once a project manager is assigned to the sale there. If it arrived under another email address, fill in the handoff on that project.";

const REMOVED = "[Removed: it reads like a password or ID number]";
const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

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

/** The key whose label begins what was answered, or undefined. */
function labelled<K extends string>(labels: Record<K, string>, text: string | undefined) {
  const given = bare(text ?? "");
  if (!given) return undefined;
  return (Object.keys(labels) as K[]).find((key) => bare(labels[key]).startsWith(given) || given.startsWith(bare(labels[key])));
}

const yesNo = (text: string | undefined) => (!text ? undefined : /^y/i.test(text.trim()));

/** "Sent to the client", "Already received from the client" or "Not sent yet". */
function formState(text: string | undefined): SalesFormState | undefined {
  const t = text?.trim().toLowerCase() ?? "";
  if (!t) return undefined;
  if (t.startsWith("not")) return "not_sent";
  if (t.startsWith("already") || t.startsWith("received")) return "received";
  if (t.startsWith("sent")) return "sent";
  return undefined;
}

/** "Name - hot" or "Name": a line is warm unless it says hot. */
function addons(text: string | undefined) {
  const lines = items(text);
  if (!lines) return undefined;
  return lines.map((line) => {
    const hot = /[-–:]\s*hot\s*$/i.test(line);
    return {
      name: line.replace(/\s*[-–:]\s*(hot|warm)\s*$/i, "").trim(),
      interest: (hot ? "hot" : "warm") as InterestLevel,
    };
  });
}

/** What a submission says, as a handoff save. Pure, so it can be tested without a form. */
export function handoffFromAnswers(answers: Answered[]) {
  const one = (title: string) => answerTo(answers, title).join(", ").trim() || undefined;
  const date = (title: string) => /^\d{4}-\d{2}-\d{2}$/.test(one(title) ?? "") ? one(title) : undefined;
  const manuscript = one("Manuscript Status");
  const words = Number(one("Manuscript Word Count")?.replace(/[, ]/g, ""));
  const risks = answerTo(answers, "Risk Flags");
  const noRisks = risks.length > 0 && risks.every((r) => /^none/i.test(r));
  const riskFlags = noRisks
    ? []
    : risks.flatMap((r) => {
        const key = labelled(RISK_FLAG_LABELS, r);
        return key ? [key] : [];
      });
  const deliverables = items(one("Deliverables Promised"));
  const forms = {
    cover_design: formState(one("Cover Form")),
    editing_proofreading: formState(one("Editing and Proofreading Form")),
    formatting_publishing: formState(one("Formatting and Publishing Form")),
    illustration: formState(one("Illustration Form")),
  };
  const body = {
    manuscriptStatus: MANUSCRIPT_STATUSES.find((st) => MANUSCRIPT_STATUS_LABELS[st] === manuscript),
    manuscriptWordCount: Number.isInteger(words) && words > 0 ? words : undefined,
    forms: Object.fromEntries(Object.entries(forms).filter(([, state]) => state)),
    targetDate: date("Target Date"),
    dateFlexibility: labelled(DATE_FLEXIBILITY_LABELS, one("How Firm Is the Date")),
    deliverablesPromised: deliverables,
    revisionTerms: labelled(REVISION_TERMS_LABELS, one("Revision Terms")),
    addons: addons(one("Add-ons Discussed")),
    paymentStatus: labelled(PAYMENT_STATUS_LABELS, one("Payment Status")),
    workMayStartUnpaid: yesNo(one("Work May Start Before Final Payment")),
    riskFlags: risks.length > 0 ? riskFlags : undefined,
    needsSignoff: yesNo(one("Needs PM Sign-off")),
    signoffNote: one("Sign-off Note"),
  };
  // Left out when unanswered, so a save never clears what staff recorded since.
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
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

async function markFromGoogle(db: Db, projectId: string) {
  await db
    .insert(handoffs)
    .values({ projectId, source: "google_form" })
    .onConflictDoUpdate({ target: handoffs.projectId, set: { source: "google_form" } });
}

/**
 * The client's project from the ERP that no handoff has been handed over on yet,
 * the newest first. A sale's project is made there, so the handoff goes onto it.
 */
async function fromErp(db: Db, clientId: string) {
  const [found] = await db
    .select({ id: projects.id, title: projects.bookTitle, genre: projects.genre, pmId: projects.pmId, amId: projects.amId })
    .from(projects)
    .innerJoin(erpLinks, and(eq(erpLinks.projectId, projects.id), eq(erpLinks.kind, "project")))
    .leftJoin(handoffs, eq(handoffs.projectId, projects.id))
    .where(
      and(
        eq(projects.clientId, clientId),
        eq(projects.state, "active"),
        isNull(projects.archivedAt),
        sql`coalesce(${handoffs.status}::text, 'draft') not in ('submitted', 'confirmed')`,
      ),
    )
    .orderBy(desc(erpLinks.erpId))
    .limit(1);
  return found;
}

/** Whether new ERP projects arrive here by themselves, so that we make none of our own. */
async function projectsStartInErp(db: Db) {
  const [state] = await db.select({ newAfter: erpState.newAfter }).from(erpState);
  return state?.newAfter != null;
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
    timeZone: timeZone ?? undefined,
  };

  const [existing] = await db.select().from(clients).where(sql`lower(${clients.email}) = ${email}`);
  const target = existing ? await fromErp(db, existing.id) : undefined;
  if (!target && (await projectsStartInErp(db))) throw new AppError(409, AWAITING_ERP);
  let clientId: string;
  // One client has one PM: a further book goes to whoever has their latest one.
  let theirPm: string | null = null;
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
      .select({ id: projects.id, title: projects.bookTitle, pmId: projects.pmId, state: projects.state })
      .from(projects)
      .where(eq(projects.clientId, clientId))
      .orderBy(desc(projects.createdAt));
    theirPm = books.find((book) => book.state === "active" && book.pmId)?.pmId ?? null;
    if (books.some((book) => book.id !== target?.id && bare(book.title) === bare(bookTitle))) {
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

  // What the ERP already says about the team stands; only the gaps are filled.
  const project = target
    ? await updateProject(db, acting, target.id, {
        bookTitle,
        genre: one("Genre") ?? target.genre,
        pmId: target.pmId ?? theirPm ?? pm?.id ?? null,
        amId: target.amId ?? am?.id ?? null,
      })
    : await createProject(db, acting, {
        clientId,
        bookTitle,
        genre: one("Genre"),
        pmId: theirPm ?? pm?.id ?? null,
        amId: am?.id ?? null,
      });
  if (target) notes.push(`Put on the project from the ERP, "${target.title}"`);
  const pmId = target ? project.pmId : pm?.id;
  const amId = target ? project.amId : am?.id;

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
    if (!/^illustration/i.test(extra)) notes.push(`Additional service: ${extra}`);
  }

  await saveHandoff(db, acting, project.id, handoffFromAnswers(answers));
  await markFromGoogle(db, project.id);
  // A complete handoff goes to the PM at once, and the PM is told.
  const { missing } = await getHandoff(db, project.id);
  const accepted = missing.length === 0 && (await submitHandoff(db, sender, project.id)).status === "confirmed";

  // Cards go to the PM; until there is one, to an admin.
  const [admin] = await db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(and(inArray(staffUsers.role, [...ADMIN_ROLES]), eq(staffUsers.isActive, true)))
    .orderBy(asc(staffUsers.role))
    .limit(1);
  const ownerId = pmId ?? admin?.id ?? sender.id;
  const card = (title: string, description: string, estimatedHours: number, days: number) =>
    createTask(
      db,
      acting,
      project.id,
      { title, description, estimatedHours, priority: "high", dueDate: daysFrom(now, days), ownerId },
      { internal: true },
    );
  if (!pmId || !amId) {
    await card(`Assign the PM and AM: ${bookTitle}`, "The sales handoff does not name them.", 0.25, 0);
  }
  const [{ work }] = await db
    .select({ work: count() })
    .from(tasks)
    .where(and(eq(tasks.projectId, project.id), isNotNull(tasks.clientType)));
  if (work > 0) {
    await card(
      setDatesTitle(bookTitle),
      "Once the client's forms are in, the project agent drafts a roadmap with dates for you to change and approve. Set any it leaves out by hand.",
      0.25,
      5,
    );
  }
  if (!accepted) {
    await card(
      handoffReviewTitle(bookTitle),
      [
        "Check what sales sent, then accept it or send it back on the project's handoff page.",
        ...(missing.length > 0 ? [`Still missing: ${missing.join(", ")}`] : []),
        ...notes,
      ].join("\n"),
      0.5,
      1,
    );
  } else if (notes.length > 0) {
    await card(`Read the notes on the sales handoff: ${bookTitle}`, notes.join("\n"), 0.25, 1);
  }

  await db.insert(timelineEntries).values({
    projectId: project.id,
    occurredAt: now,
    recordedByType: "system",
    kind: "record_change",
    summary: target
      ? `The sales handoff form sent by ${sender.name} was put on this project from the ERP`
      : `Created from the sales handoff form sent by ${sender.name}`,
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
    }, { internal: true });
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

/**
 * Takes in the submissions that were waiting for their ERP project, once it is
 * here. One whose sender cannot be vouched for is left for a person.
 */
export async function takeWaitingHandoffs(db: Db, options: Options = {}) {
  const waiting = await db
    .select()
    .from(handoffResponses)
    .where(and(isNull(handoffResponses.projectId), eq(handoffResponses.held, AWAITING_ERP)));
  const taken: HandoffResult[] = [];
  for (const row of waiting) {
    const email = answerTo(row.answers, "Client Email").join("").trim().toLowerCase();
    const [client] = await db.select({ id: clients.id }).from(clients).where(sql`lower(${clients.email}) = ${email}`);
    if (!client || !(await fromErp(db, client.id))) continue;
    const sender = await staffByEmail(db, row.submittedBy ?? undefined);
    if (sender && worksLeads(sender.role)) taken.push(await carryOut(db, row.id, sender, row.answers, options));
  }
  return taken;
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

/** Submissions that did not become a project, newest first. */
export async function listHeldHandoffs(db: Db): Promise<HeldHandoffDto[]> {
  const rows = await db
    .select()
    .from(handoffResponses)
    .where(and(isNull(handoffResponses.projectId), isNotNull(handoffResponses.held)))
    .orderBy(desc(handoffResponses.submittedAt));
  const said = (answers: Answered[], title: string) => answerTo(answers, title).join(", ").trim() || "Not given";
  return rows.map((row) => ({
    id: row.id,
    clientName: said(row.answers, "Client Name"),
    bookTitle: said(row.answers, "Book Title"),
    submittedBy: row.submittedBy,
    submittedAt: row.submittedAt.toISOString(),
    reason: row.held ?? "",
  }));
}

export const recentHandoffs = (db: Db, limit = 10) =>
  db.select().from(handoffResponses).orderBy(desc(handoffResponses.submittedAt)).limit(limit);
