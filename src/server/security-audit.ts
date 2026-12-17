import type { Db } from "@/db/client";
import { securityAuditLogs } from "@/db/schema";

export type SecurityAuditEntry = {
  event: string;
  actorId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
};

/** Writes an immutable security/auth/RBAC audit entry inside the caller's DB or transaction. */
export async function logSecurityAudit(db: Db, entry: SecurityAuditEntry): Promise<void> {
  await db.insert(securityAuditLogs).values({
    event: entry.event,
    actorId: entry.actorId ?? null,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
    summary: entry.summary,
    metadata: entry.metadata ?? null,
  });
}
