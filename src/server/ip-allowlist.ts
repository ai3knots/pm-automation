import "server-only";

import { asc, eq, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { ipAllowlistEntries, securitySettings } from "@/db/schema";
import type { StaffDto } from "@/lib/domain";
import { type Actor, can } from "@/lib/rbac";

import { ensureActor } from "./access";
import { AppError } from "./errors";
import { logSecurityAudit } from "./security-audit";
import type { RequestMeta } from "./staff";
import { parseId } from "./validation";
import {
  ipAllowlistCreateSchema,
  ipAllowlistToggleSchema,
  ipAllowlistUpdateSchema,
  parseRbac,
} from "./validation-rbac";

export type IpAllowlistEntryDto = {
  id: string;
  label: string;
  cidr: string;
  isActive: boolean;
  createdAt: string;
};

export type IpAllowlistStateDto = {
  enabled: boolean;
  entries: IpAllowlistEntryDto[];
};

export function extractClientIp(headers: Headers | Record<string, string | string[] | undefined>): string | null {
  const getHeader = (name: string): string | null => {
    if (headers instanceof Headers) return headers.get(name);
    const val = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(val)) return val[0] ?? null;
    return val ?? null;
  };

  const hopsRaw = process.env.TRUSTED_PROXY_HOPS;
  const hops = hopsRaw !== undefined ? Math.max(0, Number.parseInt(hopsRaw, 10) || 0) : 1;

  const xff = getHeader("x-forwarded-for");
  let rawIp: string | null = null;

  if (xff && hops > 0) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      rawIp = parts[Math.max(0, parts.length - hops)] ?? null;
    }
  }

  if (!rawIp) {
    rawIp = getHeader("x-real-ip") ?? getHeader("cf-connecting-ip");
  }

  if (!rawIp) return null;
  const trimmed = rawIp.trim();
  if (trimmed.startsWith("::ffff:")) {
    return trimmed.slice("::ffff:".length);
  }
  return trimmed;
}

async function normalizeCidr(db: Db, rawCidr: string): Promise<string> {
  try {
    const res = await db.execute<{ normalized: string }>(
      sql`SELECT ${rawCidr}::cidr::text AS normalized`,
    );
    const normalized = res.rows[0]?.normalized;
    if (!normalized) throw new Error("Empty CIDR");
    return normalized;
  } catch {
    throw new AppError(400, "Enter a valid IPv4 or IPv6 address / CIDR range");
  }
}

export async function isIpAllowed(
  db: Db,
  ipAddress: string | null,
): Promise<{ allowed: boolean; enabled: boolean }> {
  const [settings] = await db
    .select({ enabled: securitySettings.ipAllowlistEnabled })
    .from(securitySettings)
    .where(eq(securitySettings.id, true));

  if (!settings?.enabled) {
    return { allowed: true, enabled: false };
  }
  if (!ipAddress) {
    return { allowed: false, enabled: true };
  }

  try {
    const res = await db.execute<{ ok: number }>(sql`
      SELECT 1 AS ok
      FROM ip_allowlist_entries
      WHERE is_active = true AND ${ipAddress}::inet <<= cidr::cidr
      LIMIT 1
    `);
    return { allowed: res.rows.length > 0, enabled: true };
  } catch {
    return { allowed: false, enabled: true };
  }
}

async function assertNotSelfLockout(
  tx: Db,
  actor: Actor,
  ipAddress: string | null | undefined,
): Promise<void> {
  if (actor.bypassIpAllowlist) return;
  const check = await isIpAllowed(tx, ipAddress ?? null);
  if (check.enabled && !check.allowed) {
    throw new AppError(
      400,
      "This change would lock out your own current IP address. Add your IP to the active allowlist or enable IP allowlist bypass first.",
    );
  }
}

export async function getIpAllowlistState(
  db: Db,
  actorOrDto: Actor | StaffDto,
): Promise<IpAllowlistStateDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "security.manage") && !can(actor, "audit.read")) {
    throw new AppError(403, "Your role does not have access to IP allowlist settings");
  }

  const [[settings], entries] = await Promise.all([
    db
      .select({ enabled: securitySettings.ipAllowlistEnabled })
      .from(securitySettings)
      .where(eq(securitySettings.id, true)),
    db.select().from(ipAllowlistEntries).orderBy(asc(ipAllowlistEntries.label)),
  ]);

  return {
    enabled: settings?.enabled ?? false,
    entries: entries.map((e) => ({
      id: e.id,
      label: e.label,
      cidr: e.cidr,
      isActive: e.isActive,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function toggleIpAllowlist(
  db: Db,
  actorOrDto: Actor | StaffDto,
  input: unknown,
  meta?: RequestMeta,
): Promise<{ enabled: boolean }> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "security.manage")) {
    throw new AppError(403, "Your role does not have permission to manage security settings");
  }
  const { enabled } = parseRbac(ipAllowlistToggleSchema, input);

  return db.transaction(async (tx) => {
    await tx
      .insert(securitySettings)
      .values({
        id: true,
        ipAllowlistEnabled: enabled,
        updatedById: actor.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: securitySettings.id,
        set: {
          ipAllowlistEnabled: enabled,
          updatedById: actor.id,
          updatedAt: new Date(),
        },
      });

    if (enabled) {
      await assertNotSelfLockout(tx, actor, meta?.ipAddress);
    }

    await logSecurityAudit(tx, {
      event: "security.ip_allowlist_toggled",
      actorId: actor.id,
      targetType: "security_settings",
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: enabled ? "Enabled office IP allowlist" : "Disabled office IP allowlist",
      metadata: { enabled },
    });

    return { enabled };
  });
}

export async function createIpAllowlistEntry(
  db: Db,
  actorOrDto: Actor | StaffDto,
  input: unknown,
  meta?: RequestMeta,
): Promise<IpAllowlistEntryDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "security.manage")) {
    throw new AppError(403, "Your role does not have permission to manage IP allowlist");
  }
  const parsed = parseRbac(ipAllowlistCreateSchema, input);
  const cidr = await normalizeCidr(db, parsed.cidr);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(ipAllowlistEntries)
      .values({
        label: parsed.label,
        cidr,
        isActive: parsed.isActive ?? true,
        createdById: actor.id,
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      throw new AppError(409, "That IP / CIDR range is already in the allowlist");
    }

    await logSecurityAudit(tx, {
      event: "security.ip_entry_created",
      actorId: actor.id,
      targetType: "ip_allowlist_entry",
      targetId: created.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Added IP allowlist entry "${created.label}" (${created.cidr})`,
    });

    return {
      id: created.id,
      label: created.label,
      cidr: created.cidr,
      isActive: created.isActive,
      createdAt: created.createdAt.toISOString(),
    };
  });
}

export async function updateIpAllowlistEntry(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  input: unknown,
  meta?: RequestMeta,
): Promise<IpAllowlistEntryDto> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "security.manage")) {
    throw new AppError(403, "Your role does not have permission to manage IP allowlist");
  }
  const entryId = parseId(id);
  const parsed = parseRbac(ipAllowlistUpdateSchema, input);
  const cidr = parsed.cidr !== undefined ? await normalizeCidr(db, parsed.cidr) : undefined;

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(ipAllowlistEntries)
      .set({
        ...(parsed.label !== undefined ? { label: parsed.label } : {}),
        ...(cidr !== undefined ? { cidr } : {}),
        ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(ipAllowlistEntries.id, entryId))
      .returning();

    if (!updated) throw new AppError(404, "IP allowlist entry not found");

    await assertNotSelfLockout(tx, actor, meta?.ipAddress);

    await logSecurityAudit(tx, {
      event: "security.ip_entry_updated",
      actorId: actor.id,
      targetType: "ip_allowlist_entry",
      targetId: updated.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Updated IP allowlist entry "${updated.label}" (${updated.cidr})`,
    });

    return {
      id: updated.id,
      label: updated.label,
      cidr: updated.cidr,
      isActive: updated.isActive,
      createdAt: updated.createdAt.toISOString(),
    };
  });
}

export async function deleteIpAllowlistEntry(
  db: Db,
  actorOrDto: Actor | StaffDto,
  id: string,
  meta?: RequestMeta,
): Promise<{ deleted: true }> {
  const actor = await ensureActor(db, actorOrDto);
  if (!can(actor, "security.manage")) {
    throw new AppError(403, "Your role does not have permission to manage IP allowlist");
  }
  const entryId = parseId(id);

  return db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(ipAllowlistEntries)
      .where(eq(ipAllowlistEntries.id, entryId))
      .returning();

    if (!deleted) throw new AppError(404, "IP allowlist entry not found");

    await assertNotSelfLockout(tx, actor, meta?.ipAddress);

    await logSecurityAudit(tx, {
      event: "security.ip_entry_deleted",
      actorId: actor.id,
      targetType: "ip_allowlist_entry",
      targetId: deleted.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      summary: `Removed IP allowlist entry "${deleted.label}" (${deleted.cidr})`,
    });

    return { deleted: true };
  });
}
