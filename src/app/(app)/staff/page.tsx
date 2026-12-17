import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";

import { requireStaff } from "@/auth/session";
import type { AuditLogEntryDto, StaffTab } from "@/components/staff/staff-types";
import { StaffView } from "@/components/staff/staff-view";
import { getDb } from "@/db";
import { securityAuditLogs, staffUsers } from "@/db/schema";
import { can } from "@/lib/rbac";
import { extractClientIp, getIpAllowlistState } from "@/server/ip-allowlist";
import { listRoles } from "@/server/roles-admin";
import { listStaff } from "@/server/staff";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Staff & Access" };

const VALID_TABS = new Set<StaffTab>(["directory", "org-chart", "roles", "security"]);

export default async function StaffPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const actor = await requireStaff("staff.read");
  const db = getDb();

  const canManageStaff = can(actor, "staff.manage");
  const canManageRoles = can(actor, "roles.manage");
  const canReadAudit = can(actor, "audit.read");
  const canManageSecurity = can(actor, "security.manage");
  const showSecurity = canReadAudit || canManageSecurity;

  const [params, hdrs, initialStaff, initialRoles, initialIpAllowlist, rawLogs] = await Promise.all([
    searchParams,
    headers(),
    listStaff(db, actor),
    listRoles(db),
    showSecurity ? getIpAllowlistState(db, actor) : Promise.resolve(null),
    canReadAudit
      ? db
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
          .orderBy(desc(securityAuditLogs.createdAt), desc(securityAuditLogs.sequence))
          .limit(100)
      : Promise.resolve([]),
  ]);

  const initialAuditLogs: AuditLogEntryDto[] = rawLogs.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));

  const requestedTab = params?.tab as StaffTab | undefined;
  const initialTab: StaffTab =
    requestedTab && VALID_TABS.has(requestedTab) && (requestedTab !== "security" || showSecurity)
      ? requestedTab
      : "directory";

  return (
    <Suspense fallback={null}>
      <StaffView
        selfId={actor.id}
        timeZone={businessTimeZone()}
        detectedIp={extractClientIp(hdrs)}
        initialTab={initialTab}
        permissions={{
          canManageStaff,
          canManageRoles,
          canReadAudit,
          canManageSecurity,
        }}
        initialStaff={initialStaff}
        initialRoles={initialRoles}
        initialAuditLogs={initialAuditLogs}
        initialIpAllowlist={initialIpAllowlist}
      />
    </Suspense>
  );
}
