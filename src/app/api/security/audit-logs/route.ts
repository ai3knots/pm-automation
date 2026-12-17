import { and, desc, eq } from "drizzle-orm";

import { securityAuditLogs, staffUsers } from "@/db/schema";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, query }) => {
    const event = query.get("event")?.trim() || undefined;
    const limitRaw = Number.parseInt(query.get("limit") ?? "100", 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 250) : 100;

    const conditions = [];
    if (event) conditions.push(eq(securityAuditLogs.event, event));

    const rows = await db
      .select({
        id: securityAuditLogs.id,
        sequence: securityAuditLogs.sequence,
        event: securityAuditLogs.event,
        actorId: securityAuditLogs.actorId,
        actorName: staffUsers.name,
        actorEmail: staffUsers.email,
        targetType: securityAuditLogs.targetType,
        targetId: securityAuditLogs.targetId,
        ipAddress: securityAuditLogs.ipAddress,
        userAgent: securityAuditLogs.userAgent,
        summary: securityAuditLogs.summary,
        metadata: securityAuditLogs.metadata,
        createdAt: securityAuditLogs.createdAt,
      })
      .from(securityAuditLogs)
      .leftJoin(staffUsers, eq(securityAuditLogs.actorId, staffUsers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(securityAuditLogs.createdAt), desc(securityAuditLogs.sequence))
      .limit(limit);

    return rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    }));
  },
  { require: "audit.read" },
);
