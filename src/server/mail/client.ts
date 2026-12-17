// A person on the account team emailing the client from a book's page, with files from
// its cards if they like. It goes to the address on the client's record and nowhere else,
// and through sendEmail, so the allowlist and the screening apply as for any email.
import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { clients, projects } from "../../db/schema";
import type { ClientEmailInfo } from "../../lib/account-work";
import type { StaffDto } from "../../lib/domain";
import { answersForClient, requireAccountTeam } from "../account-team";
import { filesToEmail, markEmailedFiles } from "../attachments";
import { AppError } from "../errors";
import { clientEmailSend, parse, parseId } from "../validation";
import { type Mailbox, mayEmail, resolveOutboundMailbox, sendEmail } from "./index";

type Env = Record<string, string | undefined>;

export const NOT_ALLOWED = "That address is not allowed for email yet; ask an admin to add it";

async function clientAddress(db: Db, projectId: string) {
  const [book] = await db
    .select({ name: clients.name, email: clients.email })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, projectId));
  if (!book) throw new AppError(404, "Project not found");
  return { name: book.name, to: book.email?.trim() || null };
}

export async function clientEmailInfo(
  db: Db,
  actor: StaffDto,
  projectId: string,
  env: Env = process.env,
): Promise<ClientEmailInfo> {
  const id = parseId(projectId);
  const { name, to } = await clientAddress(db, id);
  return { clientName: name, to, canSend: await answersForClient(db, actor, id), allowed: !!to && mayEmail(to, env) };
}

/** Sends it, and marks the files on client work as sent to the client. */
export async function emailClient(
  db: Db,
  mailbox: Mailbox | (() => Mailbox) | null,
  actor: StaffDto,
  projectId: string,
  input: unknown,
  { env = process.env, now = new Date(), mailAccountId }: { env?: Env; now?: Date; mailAccountId?: string | null } = {},
) {
  const { subject, text, attachmentIds = [] } = parse(clientEmailSend, input);
  const id = await requireAccountTeam(db, actor, projectId, "email the client");
  const { to } = await clientAddress(db, id);
  if (!to) throw new AppError(400, "The client has no email address. Add one on their record first");
  if (!mayEmail(to, env)) throw new AppError(409, NOT_ALLOWED);
  const files = await filesToEmail(db, id, attachmentIds);
  let resolvedMailbox: Mailbox;
  let resolvedAccountId: string | null = mailAccountId ?? null;
  if (mailbox) {
    resolvedMailbox = typeof mailbox === "function" ? mailbox() : mailbox;
  } else {
    const [proj] = await db.select({ brandId: projects.brandId }).from(projects).where(eq(projects.id, id));
    const resolved = await resolveOutboundMailbox(
      db,
      { brandId: proj?.brandId, staffId: actor.id, mailAccountId },
      env,
    );
    resolvedMailbox = resolved.mailbox;
    resolvedAccountId = resolved.mailAccountId;
  }
  const sent = await sendEmail(
    db,
    resolvedMailbox,
    {
      to,
      subject,
      text,
      projectId: id,
      mailAccountId: resolvedAccountId,
      files: files.map(({ name, contentType, bytes }) => ({ name, contentType, bytes })),
    },
    { env, now },
  );
  const marked = await markEmailedFiles(db, actor, files.map((f) => f.id), now);
  return { id: sent.id, to, markedSent: marked };
}
