import "server-only";

import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { ImapFlow } from "imapflow";

import type { Db } from "@/db/client";
import { mailAccounts } from "@/db/schema";

import { seal, unseal } from "../crypto/vault";
import { AppError } from "../errors";
import { parseId } from "../validation";
import { mailAccountCreate, mailAccountUpdate, parseComms } from "../validation-comms";
import { imapMailbox } from "./imap-mailbox";
import type { Mailbox } from "./index";

export type MailAccountCredentials = {
  username: string;
  password: string;
};

export type MailAccountDto = {
  id: string;
  address: string;
  displayName: string;
  purpose: "brand_shared" | "pm_personal" | "sales_personal" | "support";
  brandId: string | null;
  ownerStaffId: string | null;
  provider: "gmail_imap" | "generic_imap";
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  trustedAuthHost: string;
  uidValidity: number | null;
  lastSyncedUid: number | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  pausedUntil: string | null;
  canSend: boolean;
  canSync: boolean;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export function mailAccountAad(accountId: string): string {
  return `mail_account:${accountId}`;
}

export function unsealMailAccountCredentials(
  account: Pick<typeof mailAccounts.$inferSelect, "id" | "credentialsSealed">,
  env: Record<string, string | undefined> = process.env,
): MailAccountCredentials {
  return unseal<MailAccountCredentials>(account.credentialsSealed, mailAccountAad(account.id), env);
}

export function mailboxFromAccount(
  account: typeof mailAccounts.$inferSelect,
  env: Record<string, string | undefined> = process.env,
): Mailbox {
  const creds = unsealMailAccountCredentials(account, env);
  return imapMailbox({
    address: account.address,
    displayName: account.displayName,
    imapHost: account.imapHost,
    imapPort: account.imapPort,
    smtpHost: account.smtpHost,
    smtpPort: account.smtpPort,
    smtpSecure: account.smtpSecure,
    username: creds.username,
    password: creds.password,
  });
}

function toDto(row: typeof mailAccounts.$inferSelect): MailAccountDto {
  return {
    id: row.id,
    address: row.address,
    displayName: row.displayName,
    purpose: row.purpose,
    brandId: row.brandId,
    ownerStaffId: row.ownerStaffId,
    provider: row.provider,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecure: row.smtpSecure,
    trustedAuthHost: row.trustedAuthHost,
    uidValidity: row.uidValidity,
    lastSyncedUid: row.lastSyncedUid,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    lastError: row.lastError,
    consecutiveFailures: row.consecutiveFailures,
    pausedUntil: row.pausedUntil?.toISOString() ?? null,
    canSend: row.canSend,
    canSync: row.canSync,
    isDefault: row.isDefault,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listMailAccounts(db: Db): Promise<MailAccountDto[]> {
  const rows = await db.select().from(mailAccounts).orderBy(asc(mailAccounts.address));
  return rows.map(toDto);
}

export async function createMailAccount(
  db: Db,
  input: unknown,
  env: Record<string, string | undefined> = process.env,
): Promise<MailAccountDto> {
  const data = parseComms(mailAccountCreate, input);
  const id = randomUUID();
  const credentialsSealed = seal(
    { username: data.username, password: data.password } satisfies MailAccountCredentials,
    mailAccountAad(id),
    env,
  );

  return db.transaction(async (tx) => {
    if (data.isDefault) {
      await tx.update(mailAccounts).set({ isDefault: false, updatedAt: new Date() });
    }
    const [created] = await tx
      .insert(mailAccounts)
      .values({
        id,
        address: data.address,
        displayName: data.displayName,
        purpose: data.purpose,
        brandId: data.brandId ?? null,
        ownerStaffId: data.ownerStaffId ?? null,
        provider: data.provider,
        imapHost: data.imapHost,
        imapPort: data.imapPort,
        smtpHost: data.smtpHost,
        smtpPort: data.smtpPort,
        smtpSecure: data.smtpSecure,
        trustedAuthHost: data.trustedAuthHost,
        credentialsSealed,
        canSend: data.canSend,
        canSync: data.canSync,
        isDefault: data.isDefault,
        isActive: data.isActive,
      })
      .returning();
    return toDto(created);
  });
}

export async function updateMailAccount(
  db: Db,
  accountId: string,
  input: unknown,
  env: Record<string, string | undefined> = process.env,
): Promise<MailAccountDto> {
  const id = parseId(accountId);
  const data = parseComms(mailAccountUpdate, input);

  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(mailAccounts).where(eq(mailAccounts.id, id));
    if (!existing) throw new AppError(404, "Mail account not found");

    let credentialsSealed = existing.credentialsSealed;
    if (data.username !== undefined || data.password !== undefined) {
      const current = unsealMailAccountCredentials(existing, env);
      credentialsSealed = seal(
        {
          username: data.username ?? current.username,
          password: data.password ?? current.password,
        },
        mailAccountAad(id),
        env,
      );
    }

    if (data.isDefault === true) {
      await tx.update(mailAccounts).set({ isDefault: false, updatedAt: new Date() });
    }

    const [updated] = await tx
      .update(mailAccounts)
      .set({
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.purpose !== undefined ? { purpose: data.purpose } : {}),
        ...(data.brandId !== undefined ? { brandId: data.brandId } : {}),
        ...(data.ownerStaffId !== undefined ? { ownerStaffId: data.ownerStaffId } : {}),
        ...(data.provider !== undefined ? { provider: data.provider } : {}),
        ...(data.imapHost !== undefined ? { imapHost: data.imapHost } : {}),
        ...(data.imapPort !== undefined ? { imapPort: data.imapPort } : {}),
        ...(data.smtpHost !== undefined ? { smtpHost: data.smtpHost } : {}),
        ...(data.smtpPort !== undefined ? { smtpPort: data.smtpPort } : {}),
        ...(data.smtpSecure !== undefined ? { smtpSecure: data.smtpSecure } : {}),
        ...(data.trustedAuthHost !== undefined ? { trustedAuthHost: data.trustedAuthHost } : {}),
        ...(data.canSend !== undefined ? { canSend: data.canSend } : {}),
        ...(data.canSync !== undefined ? { canSync: data.canSync } : {}),
        ...(data.isDefault !== undefined ? { isDefault: data.isDefault } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        credentialsSealed,
        updatedAt: new Date(),
      })
      .where(eq(mailAccounts.id, id))
      .returning();

    return toDto(updated);
  });
}

export async function deleteMailAccount(db: Db, accountId: string): Promise<{ id: string }> {
  const id = parseId(accountId);
  const [deleted] = await db
    .delete(mailAccounts)
    .where(eq(mailAccounts.id, id))
    .returning({ id: mailAccounts.id });
  if (!deleted) throw new AppError(404, "Mail account not found");
  return deleted;
}

export async function testMailAccountConnection(
  db: Db,
  accountId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ ok: boolean; error?: string }> {
  const id = parseId(accountId);
  const [account] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, id));
  if (!account) throw new AppError(404, "Mail account not found");

  const creds = unsealMailAccountCredentials(account, env);
  const client = new ImapFlow({
    host: account.imapHost,
    port: account.imapPort,
    secure: true,
    auth: { user: creds.username, pass: creds.password },
    logger: false,
  });

  try {
    await client.connect();
    await client.logout();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
