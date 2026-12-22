// Sending from the company mailbox, and taking in what arrives. How the mail
// travels is passed in (see gmail.ts), so none of this needs a mail server.
import { randomUUID } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, isNull, lte, max, or, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { brands, clientFiles, clients, emails, mailAccounts, projects, roles, staffUserRoles, staffUsers, timelineEntries } from "../../db/schema";
import type { UnmatchedEmailDto } from "../../lib/account-work";
import type { ProjectEmailDto, StaffDto } from "../../lib/domain";
import type { Actor } from "../../lib/rbac";
import { redactText, SCREEN_REASON_LABELS, sensitiveIn } from "../../lib/screen";
import { ensureActor, visibleLeadsWhere } from "../access";
import { AppError } from "../errors";
import { keepFile } from "../files/registry";
import { notify } from "../notifications";
import { emailPlacement, parse, parseId } from "../validation";
import { mailboxFromAccount } from "./accounts";
import { gmailMailbox } from "./gmail";
import { type IncomingMail, parseMail } from "./parse";

export type Outgoing = {
  messageId: string;
  to: string;
  subject: string;
  text: string;
  /** The message this answers, so the client's mail program keeps the thread together. */
  inReplyTo?: string;
  files?: OutgoingFile[];
};

export type OutgoingFile = { name: string; contentType: string; bytes: Uint8Array };

/** What one email may carry in files, all together. Gmail refuses more than 25 MB. */
export const MAX_EMAIL_FILES_BYTES = 20 * 1024 * 1024;

export type Mailbox = {
  /** The address mail goes out from. */
  address: string;
  send(mail: Outgoing): Promise<void>;
  /** Messages in the inbox after this one, oldest first. Without it, recent ones. */
  fetchAfter(uid: number | null): Promise<{ uid: number; raw: Uint8Array }[]>;
};

type Env = Record<string, string | undefined>;

const tidy = (address: string) => address.trim().toLowerCase();

const allowlist = (env: Env) => (env.EMAIL_ALLOWLIST ?? "").split(",").map(tidy).filter(Boolean);

/** On the list. "@example.com" is a whole domain, "*" is anyone. */
function listed(address: string, entries: string[]) {
  const to = tidy(address);
  return entries.some(
    (entry) => entry === "*" || (entry.startsWith("@") ? to.endsWith(entry) : to === entry),
  );
}

/** For email a person sends. A blank list allows anyone. */
export function mayEmail(address: string, env: Env = process.env) {
  const entries = allowlist(env);
  return entries.length === 0 || listed(address, entries);
}

/** For email nobody presses send on. A blank list allows no one. */
export function mayAutoEmail(address: string, env: Env = process.env) {
  return listed(address, allowlist(env));
}

/** A plus tag is left off: mail from ann+books@example.com is from ann@example.com. */
export const withoutTag = (address: string) => tidy(address).replace(/^([^@+]+)\+[^@]*@/, "$1@");

/** The client with this address: exactly, or else the one client it is without a plus tag. */
async function clientAt(db: Db, address: string) {
  const [exact] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`lower(${clients.email}) = ${address}`);
  if (exact) return exact.id;
  const untagged = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`regexp_replace(lower(${clients.email}), '[+][^@]*@', '@') = ${withoutTag(address)}`)
    .limit(2);
  return untagged.length === 1 ? untagged[0].id : null;
}

/**
 * The client whose address this is, and the book it is about if that is clear. A reply in
 * one of our own threads belongs to that thread's client and book, even from an address
 * we do not know; `otherAddress` then says so, and the sender is not taken as proven.
 */
async function whose(db: Db, address: string, thread: (string | null)[]) {
  const ids = [...new Set(thread.filter((id): id is string => !!id))];
  const [replied] = ids.length
    ? await db
        .select({ clientId: emails.clientId, projectId: emails.projectId })
        .from(emails)
        .where(and(inArray(emails.messageId, ids), isNotNull(emails.clientId)))
        .orderBy(desc(emails.occurredAt))
        .limit(1)
    : [];
  const clientId = await clientAt(db, address);
  const found = replied?.clientId ?? clientId;
  if (!found) return { clientId: null, projectId: null, otherAddress: false };
  const otherAddress = !!replied?.clientId && replied.clientId !== clientId;
  if (replied?.projectId) return { clientId: found, projectId: replied.projectId, otherAddress };
  const books = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.clientId, found));
  return { clientId: found, projectId: books.length === 1 ? books[0].id : null, otherAddress };
}

/** That mail went or came, without what it said. */
async function note(
  db: Db,
  projectId: string,
  occurredAt: Date,
  summary: string,
  recordedByType: "system" | "ai" = "system",
) {
  await db.insert(timelineEntries).values({
    projectId,
    occurredAt,
    recordedByType,
    kind: "email",
    summary,
  });
}

export async function sendEmail(
  db: Db,
  mailbox: Mailbox,
  input: {
    to: string;
    subject: string;
    text: string;
    projectId?: string;
    mailAccountId?: string | null;
    inReplyTo?: string;
    /** Sent as attachments. Their names are screened like the text. */
    files?: OutgoingFile[];
  },
  {
    env = process.env,
    now = new Date(),
    auto = false,
  }: {
    env?: Env;
    now?: Date;
    /** Nobody pressed send: the stricter list applies (a blank list allows no one). */
    auto?: boolean;
  } = {},
) {
  const to = tidy(input.to);
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const text = input.text.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new AppError(400, "That is not an email address");
  if (!subject || !text) throw new AppError(400, "An email needs a subject and some text");
  if (!(auto ? mayAutoEmail(to, env) : mayEmail(to, env))) {
    throw new AppError(409, "That address is not on EMAIL_ALLOWLIST");
  }
  const files = input.files ?? [];
  if (files.reduce((sum, f) => sum + f.bytes.length, 0) > MAX_EMAIL_FILES_BYTES) {
    throw new AppError(400, "Not sent: the files are larger than 20 MB together");
  }
  const found = sensitiveIn([subject, text, ...files.map((f) => f.name)].join("\n"));
  if (found.length > 0) {
    const named = found.map((reason) => SCREEN_REASON_LABELS[reason]).join(" and ");
    throw new AppError(400, `Not sent: it reads like it contains ${named}`);
  }

  let clientId: string | null = null;
  if (input.projectId) {
    const [project] = await db
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(eq(projects.id, input.projectId));
    if (!project) throw new AppError(404, "Project not found");
    clientId = project.clientId;
  } else {
    clientId = (await whose(db, to, [])).clientId;
  }

  const messageId = `<${randomUUID()}@${mailbox.address.split("@")[1]}>`;
  const row = {
    address: to,
    subject,
    body: text,
    messageId,
    inReplyTo: input.inReplyTo ?? null,
    clientId,
    projectId: input.projectId ?? null,
    mailAccountId: input.mailAccountId ?? null,
    // Nobody pressed send: a reminder or other email the AI or the system sent.
    automatic: auto,
    occurredAt: now,
  };
  try {
    await mailbox.send({ messageId, to, subject, text, inReplyTo: input.inReplyTo, ...(files.length ? { files } : {}) });
  } catch (error) {
    await db.insert(emails).values({ ...row, state: "failed" });
    throw new AppError(502, `The mail server did not take it: ${(error as Error).message}`);
  }
  const [sent] = await db
    .insert(emails)
    .values({ ...row, state: "sent" })
    .returning();
  if (input.projectId) {
    await note(
      db,
      input.projectId,
      now,
      `${auto ? "Email sent by the AI assistant" : "Email sent"}: "${subject}"${filesNote(files)}`,
      auto ? "ai" : "system",
    );
  }
  return sent;
}

const filesNote = (files: OutgoingFile[]) =>
  files.length === 0 ? "" : ` (${files.length === 1 ? "1 file" : `${files.length} files`} attached)`;

export type IngestEmailOptions = {
  mailAccountId?: string | null;
  isPersonalMailbox?: boolean;
};

/** Takes in one message. Returns null if it has been read before or filtered as internal staff mail. */
export async function ingestEmail(
  db: Db,
  mail: IncomingMail,
  uid: number,
  now = new Date(),
  options: IngestEmailOptions = {},
) {
  return db.transaction(async (tx) => {
    const [seen] = await tx
      .select({ id: emails.id })
      .from(emails)
      .where(eq(emails.messageId, mail.messageId));
    if (seen) return null;

    if (options.isPersonalMailbox && !mail.bounce) {
      const [staffSender] = await tx
        .select({ id: staffUsers.id })
        .from(staffUsers)
        .where(and(sql`lower(${staffUsers.email}) = ${mail.from}`, eq(staffUsers.isActive, true)))
        .limit(1);
      if (staffSender) {
        const knownClient = await clientAt(tx, mail.from);
        if (!knownClient) return null;
      }
    }

    const row = {
      address: mail.from,
      messageId: mail.messageId,
      inReplyTo: mail.inReplyTo,
      senderVerified: mail.senderVerified,
      automatic: mail.automatic,
      mailAccountId: options.mailAccountId ?? null,
      mailboxUid: uid,
      occurredAt: mail.date ?? now,
    };

    if (mail.bounce) {
      const { failed, originalId } = mail.bounce;
      const [original] = await tx
        .select()
        .from(emails)
        .where(
          and(
            eq(emails.state, "sent"),
            originalId ? eq(emails.messageId, originalId) : eq(emails.address, failed ?? ""),
          ),
        )
        .orderBy(desc(emails.occurredAt))
        .limit(1);
      if (original) {
        await tx
          .update(emails)
          .set({ state: "bounced", updatedAt: now })
          .where(eq(emails.id, original.id));
        if (original.projectId) {
          await note(tx, original.projectId, row.occurredAt, `Email could not be delivered: "${original.subject}"`);
        }
      }
      const [saved] = await tx
        .insert(emails)
        .values({
          ...row,
          state: "bounce_notice",
          subject: "Delivery failed",
          clientId: original?.clientId,
          projectId: original?.projectId,
        })
        .returning();
      return saved;
    }

    const { clientId, projectId, otherAddress } = await whose(tx, mail.from, [
      mail.inReplyTo,
      ...(mail.references ?? []),
    ]);
    // Mail nobody can be matched to is listed for a person to place. Either way, whatever
    // must never be stored is masked and the rest kept, so June and the team can still
    // read what was asked; `heldBack` says what was taken out.
    const found = sensitiveIn(`${mail.subject}\n${mail.text}`);
    const heldBack =
      found.length > 0 ? found.map((reason) => SCREEN_REASON_LABELS[reason]).join(" and ") : null;
    const [saved] = await tx
      .insert(emails)
      .values({
        ...row,
        // A reply in our thread from another address cannot be taken as the client's own.
        senderVerified: otherAddress ? false : row.senderVerified,
        state: clientId ? "received" : "unmatched",
        subject: heldBack ? redactText(mail.subject).text : mail.subject,
        body: heldBack ? redactText(mail.text).text : mail.text,
        heldBack,
        clientId,
        projectId,
      })
      .returning();
    // Files a client sent are kept for June and the team to read. A stranger's are not,
    // and are not there to keep once a person places the mail: the client can send them again.
    if (clientId) {
      for (const file of mail.attachments) {
        await keepFile(tx, {
          clientId,
          projectId,
          source: "email",
          sourceRef: saved.id,
          name: file.name,
          contentType: file.contentType,
          receivedAt: row.occurredAt,
          bytes: file.bytes,
        });
      }
    }
    if (projectId) {
      const doubt = saved.senderVerified === false ? " (the sender could not be verified)" : "";
      const what = mail.automatic ? "Automatic reply received" : "Email received from the client";
      await note(tx, projectId, row.occurredAt, `${what}${doubt}`);
    }
    return saved;
  });
}

/** Reads what has arrived since last time. */
export async function checkMail(db: Db, mailbox: Mailbox, now = new Date()) {
  const [{ last }] = await db
    .select({ last: max(emails.mailboxUid) })
    .from(emails)
    .where(isNotNull(emails.mailboxUid));
  const taken = [];
  for (const { uid, raw } of await mailbox.fetchAfter(last)) {
    const saved = await ingestEmail(db, await parseMail(raw), uid, now);
    if (saved) taken.push(saved);
  }
  return taken;
}

const MAIL_LOCK = 84720014;

/**
 * Reads new mail unless someone else is reading it right now (the worker, or a call that
 * asked for a fresh look). Null when it was already being read.
 */
export async function checkMailOnce(db: Db, mailbox: Mailbox, now = new Date()) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ got: boolean }>(sql`select pg_try_advisory_xact_lock(${MAIL_LOCK}) as got`);
    if (!rows[0]?.got) return null;
    return checkMail(tx, mailbox, now);
  });
}

const UNMATCHED_SHOWN = 50;

/** Mail that came in from an address no client has, newest first, for a person to place. */
export async function listUnmatchedEmails(db: Db): Promise<UnmatchedEmailDto[]> {
  const rows = await db
    .select()
    .from(emails)
    .where(and(eq(emails.state, "unmatched"), eq(emails.automatic, false)))
    .orderBy(desc(emails.occurredAt))
    .limit(UNMATCHED_SHOWN);
  return rows.map((row) => ({
    id: row.id,
    address: row.address,
    subject: row.subject,
    body: row.body,
    heldBack: row.heldBack,
    occurredAt: row.occurredAt.toISOString(),
    senderVerified: row.senderVerified,
  }));
}

/**
 * Puts unmatched mail on the book it is about, and its client, as if it had been matched
 * when it came in: it is noted on the book's timeline and June and the AI can read it.
 */
export async function placeEmail(db: Db, actor: StaffDto, emailId: string, input: unknown, now = new Date()) {
  const { projectId } = parse(emailPlacement, input);
  return db.transaction(async (tx) => {
    const [mail] = await tx
      .select()
      .from(emails)
      .where(eq(emails.id, parseId(emailId)))
      .for("update");
    if (!mail) throw new AppError(404, "Email not found");
    if (mail.state !== "unmatched") throw new AppError(409, "That email has already been placed");
    const [book] = await tx
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!book) throw new AppError(404, "Project not found");
    const [placed] = await tx
      .update(emails)
      .set({ state: "received", clientId: book.clientId, projectId, updatedAt: now })
      .where(eq(emails.id, mail.id))
      .returning();
    const doubt = mail.senderVerified === false ? ", the sender could not be verified" : "";
    await note(tx, projectId, mail.occurredAt, `Email received from ${mail.address} (placed on this book by ${actor.name}${doubt})`);
    return { id: placed.id, projectId };
  });
}

/**
 * Puts a known client's email on one of their books, when which book it is about was not
 * clear as it came in (they have more than one). `by` says who decided, for the timeline.
 */
export async function fileClientEmail(
  db: Db,
  { emailId, projectId, by, now = new Date() }: { emailId: string; projectId: string; by: string; now?: Date },
) {
  return db.transaction(async (tx) => {
    const [mail] = await tx
      .select()
      .from(emails)
      .where(eq(emails.id, parseId(emailId)))
      .for("update");
    if (!mail) throw new AppError(404, "Email not found");
    if (mail.state !== "received" || mail.projectId) throw new AppError(409, "That email is already on a book");
    const [book] = await tx
      .select({ clientId: projects.clientId })
      .from(projects)
      .where(eq(projects.id, parseId(projectId)));
    if (!book || book.clientId !== mail.clientId) throw new AppError(404, "That book is not this client’s");
    const [placed] = await tx
      .update(emails)
      .set({ projectId, updatedAt: now })
      .where(eq(emails.id, mail.id))
      .returning();
    // Its attachments go with it.
    await tx
      .update(clientFiles)
      .set({ projectId })
      .where(and(eq(clientFiles.source, "email"), eq(clientFiles.sourceRef, mail.id), isNull(clientFiles.projectId)));
    const doubt = mail.senderVerified === false ? ", the sender could not be verified" : "";
    await note(tx, projectId, mail.occurredAt, `Email received from the client (put on this book by ${by}${doubt})`);
    return placed;
  });
}

export const listEmails = (db: Db, limit = 20) =>
  db.select().from(emails).orderBy(desc(emails.occurredAt)).limit(limit);

/** One email on a project, for account management to inspect from an AI citation. */
export async function getProjectEmail(
  db: Db,
  projectId: string,
  emailId: string,
): Promise<ProjectEmailDto> {
  const [row] = await db
    .select()
    .from(emails)
    .where(and(eq(emails.id, parseId(emailId)), eq(emails.projectId, parseId(projectId))));
  if (!row) throw new AppError(404, "Email not found");
  return {
    id: row.id,
    projectId: row.projectId!,
    direction: row.state === "received" ? "from_client" : "to_client",
    subject: row.subject,
    body: row.body ?? "",
    address: row.address,
    occurredAt: row.occurredAt.toISOString(),
    verified: row.state === "received" ? row.senderVerified : null,
    automatic: row.automatic,
  };
}

export const MAX_CONCURRENT_MAILBOXES = 3;

export async function syncMailboxAccount(
  db: Db,
  account: typeof mailAccounts.$inferSelect,
  options: {
    mailboxFactory?: (account: typeof mailAccounts.$inferSelect) => Mailbox;
    now?: Date;
    env?: Env;
  } = {},
): Promise<{ accountId: string; address: string; ingested: number; skipped?: boolean; error?: string }> {
  const now = options.now ?? new Date();
  const isPersonal = account.purpose === "pm_personal" || account.purpose === "sales_personal";

  try {
    const result = await db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ got: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtext(${`mail_account:${account.id}`})) AS got`,
      );
      if (!rows[0]?.got) return { skipped: true as const, ingested: 0 };

      let lastUid = account.lastSyncedUid;
      if (lastUid === null) {
        const [{ last }] = await tx
          .select({ last: max(emails.mailboxUid) })
          .from(emails)
          .where(eq(emails.mailAccountId, account.id));
        lastUid = last ?? null;
      }

      const mailbox = options.mailboxFactory
        ? options.mailboxFactory(account)
        : mailboxFromAccount(account, options.env);
      const messages = await mailbox.fetchAfter(lastUid);
      let ingested = 0;
      let highestUid = lastUid;

      for (const { uid, raw } of messages) {
        if (highestUid === null || uid > highestUid) highestUid = uid;
        const parsed = await parseMail(raw, { trustedAuthHost: account.trustedAuthHost });
        const saved = await ingestEmail(tx, parsed, uid, now, {
          mailAccountId: account.id,
          isPersonalMailbox: isPersonal,
        });
        if (saved) ingested += 1;
      }

      await tx
        .update(mailAccounts)
        .set({
          lastSyncedUid: highestUid,
          lastSyncedAt: now,
          lastError: null,
          consecutiveFailures: 0,
          pausedUntil: null,
          updatedAt: now,
        })
        .where(eq(mailAccounts.id, account.id));

      return { skipped: false as const, ingested };
    });

    return {
      accountId: account.id,
      address: account.address,
      ingested: result.ingested,
      ...(result.skipped ? { skipped: true } : {}),
    };
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    const failures = account.consecutiveFailures + 1;
    const backoffMinutes = Math.min(60, 2 ** failures);
    const pausedUntil = new Date(now.getTime() + backoffMinutes * 60_000);

    await db
      .update(mailAccounts)
      .set({
        consecutiveFailures: failures,
        lastError: message,
        pausedUntil,
        updatedAt: now,
      })
      .where(eq(mailAccounts.id, account.id))
      .catch(() => {});

    if (failures >= 3) {
      const admins = await db
        .select({ id: staffUserRoles.staffId })
        .from(staffUserRoles)
        .innerJoin(roles, eq(staffUserRoles.roleId, roles.id))
        .where(eq(roles.isSystemAdmin, true))
        .catch(() => []);
      for (const admin of admins) {
        await notify(db, {
          recipientId: admin.id,
          kind: "mailbox_error",
          title: `Mailbox sync failing: ${account.address}`,
          body: message,
          href: "/settings/mail-accounts",
          entityType: "mail_account",
          entityId: account.id,
          dedupeKey: `mailbox_error:${account.id}:${failures}`,
        }).catch(() => {});
      }
    }

    return {
      accountId: account.id,
      address: account.address,
      ingested: 0,
      error: message,
    };
  }
}

export async function syncAllMailboxes(
  db: Db,
  options: {
    mailboxFactory?: (account: typeof mailAccounts.$inferSelect) => Mailbox;
    now?: Date;
    env?: Env;
    concurrency?: number;
  } = {},
) {
  const now = options.now ?? new Date();
  const accounts = await db
    .select()
    .from(mailAccounts)
    .where(
      and(
        eq(mailAccounts.isActive, true),
        eq(mailAccounts.canSync, true),
        or(isNull(mailAccounts.pausedUntil), lte(mailAccounts.pausedUntil, now)),
      ),
    );

  const concurrency = Math.max(1, Math.min(options.concurrency ?? MAX_CONCURRENT_MAILBOXES, MAX_CONCURRENT_MAILBOXES));
  const results: Awaited<ReturnType<typeof syncMailboxAccount>>[] = [];
  let index = 0;

  async function worker() {
    while (index < accounts.length) {
      const current = accounts[index++];
      results.push(await syncMailboxAccount(db, current, options));
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, accounts.length) }, () => worker()));
  return results;
}

export async function resolveOutboundMailbox(
  db: Db,
  options: { brandId?: string | null; staffId?: string | null; mailAccountId?: string | null } = {},
  env: Env = process.env,
): Promise<{ mailbox: Mailbox; mailAccountId: string | null }> {
  const pick = async (where: ReturnType<typeof and>) => {
    const [row] = await db
      .select()
      .from(mailAccounts)
      .where(and(eq(mailAccounts.isActive, true), eq(mailAccounts.canSend, true), where))
      .limit(1);
    return row ?? null;
  };

  let account: typeof mailAccounts.$inferSelect | null = null;
  if (options.mailAccountId) {
    account = await pick(eq(mailAccounts.id, parseId(options.mailAccountId)));
  }
  if (!account && options.staffId) {
    account = await pick(eq(mailAccounts.ownerStaffId, options.staffId));
  }
  if (!account && options.brandId) {
    const [brand] = await db
      .select({ defaultMailAccountId: brands.defaultMailAccountId })
      .from(brands)
      .where(eq(brands.id, options.brandId));
    if (brand?.defaultMailAccountId) {
      account = await pick(eq(mailAccounts.id, brand.defaultMailAccountId));
    }
    if (!account) {
      account = await pick(and(eq(mailAccounts.brandId, options.brandId), eq(mailAccounts.purpose, "brand_shared")));
    }
  }
  if (!account) {
    account = await pick(eq(mailAccounts.isDefault, true));
  }
  if (account) {
    return { mailbox: mailboxFromAccount(account, env), mailAccountId: account.id };
  }
  return { mailbox: gmailMailbox(env), mailAccountId: null };
}

export async function listLeadEmails(
  db: Db,
  actorOrDto: Actor | StaffDto,
  clientId: string,
) {
  const actor = await ensureActor(db, actorOrDto);
  const id = parseId(clientId);
  const [exists] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, id));
  if (!exists) throw new AppError(404, "Lead not found");

  const visibility = await visibleLeadsWhere(db, actor, "client_comms.read");
  const [visible] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(visibility ? and(eq(clients.id, id), visibility) : eq(clients.id, id));
  if (!visible) throw new AppError(403, "Your role does not have access to this lead");

  const rows = await db
    .select({
      email: emails,
      mailAccountAddress: mailAccounts.address,
    })
    .from(emails)
    .leftJoin(mailAccounts, eq(emails.mailAccountId, mailAccounts.id))
    .where(eq(emails.clientId, id))
    .orderBy(desc(emails.occurredAt))
    .limit(100);

  return rows.map(({ email, mailAccountAddress }) => ({
    id: email.id,
    projectId: email.projectId,
    mailAccountId: email.mailAccountId,
    mailAccountAddress: mailAccountAddress ?? null,
    state: email.state,
    address: email.address,
    subject: email.subject,
    body: email.body,
    heldBack: email.heldBack,
    senderVerified: email.senderVerified,
    automatic: email.automatic,
    occurredAt: email.occurredAt.toISOString(),
  }));
}
