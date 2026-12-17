"use client";

import { GitFork, ShieldCheck, ShieldEllipsis, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { IpAllowlistStateDto } from "@/server/ip-allowlist";
import type { RoleAdminDto } from "@/server/roles-admin";
import type { StaffDirectoryDto } from "@/server/staff";

import { OrgChartTab } from "./org-chart-tab";
import { RolesMatrixTab } from "./roles-matrix-tab";
import { SecurityTab } from "./security-tab";
import { StaffDirectoryTab } from "./staff-directory-tab";
import type { AuditLogEntryDto, StaffConsoleProps, StaffTab } from "./staff-types";

export function StaffView({
  selfId,
  timeZone,
  detectedIp,
  initialTab = "directory",
  permissions,
  initialStaff,
  initialRoles,
  initialAuditLogs,
  initialIpAllowlist,
}: StaffConsoleProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [staff, setStaff] = useState<StaffDirectoryDto[]>(initialStaff);
  const [roles, setRoles] = useState<RoleAdminDto[]>(initialRoles);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntryDto[]>(initialAuditLogs);
  const [ipAllowlist, setIpAllowlist] = useState<IpAllowlistStateDto | null>(initialIpAllowlist);

  const showSecurityTab = permissions.canReadAudit || permissions.canManageSecurity;

  const urlTab = searchParams.get("tab") as StaffTab | null;
  const activeTab: StaffTab =
    urlTab &&
    (["directory", "org-chart", "roles", "security"] as const).includes(urlTab) &&
    (urlTab !== "security" || showSecurityTab)
      ? urlTab
      : initialTab;

  const handleTabChange = (value: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("tab", value);
    router.replace(`/staff?${next.toString()}`, { scroll: false });
  };

  const refreshAll = useCallback(async () => {
    const requests: Promise<void>[] = [
      fetch("/api/staff")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setStaff(d);
        }),
      fetch("/api/roles")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d) setRoles(d);
        }),
    ];

    if (permissions.canReadAudit) {
      requests.push(
        fetch("/api/security/audit-logs")
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d) setAuditLogs(d);
          }),
      );
    }

    if (showSecurityTab) {
      requests.push(
        fetch("/api/security/ip-allowlist")
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d) setIpAllowlist(d);
          }),
      );
    }

    await Promise.all(requests);
  }, [permissions.canReadAudit, showSecurityTab]);

  const activeCount = staff.filter((s) => s.isActive).length;
  const customRoleCount = roles.filter((r) => !r.isSystem).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Staff & Access"
        description="Manage team accounts, multi-level reporting lines, capability scopes, and office IP security."
        badges={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{activeCount} active staff</Badge>
            <Badge variant="outline">{customRoleCount} custom roles</Badge>
            {ipAllowlist && (
              <Badge variant={ipAllowlist.enabled ? "default" : "secondary"}>
                IP Allowlist: {ipAllowlist.enabled ? "Enforced" : "Off"}
              </Badge>
            )}
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex flex-col gap-4">
        <TabsList className="w-fit">
          <TabsTrigger value="directory" className="gap-1.5">
            <Users data-icon="inline-start" aria-hidden="true" />
            Directory
          </TabsTrigger>
          <TabsTrigger value="org-chart" className="gap-1.5">
            <GitFork data-icon="inline-start" aria-hidden="true" />
            Org Chart
          </TabsTrigger>
          <TabsTrigger value="roles" className="gap-1.5">
            <ShieldCheck data-icon="inline-start" aria-hidden="true" />
            Roles &amp; Permissions
          </TabsTrigger>
          {showSecurityTab && (
            <TabsTrigger value="security" className="gap-1.5">
              <ShieldEllipsis data-icon="inline-start" aria-hidden="true" />
              Security &amp; Audit
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="directory">
          <StaffDirectoryTab
            selfId={selfId}
            timeZone={timeZone}
            canManageStaff={permissions.canManageStaff}
            staff={staff}
            roles={roles}
            onRefresh={refreshAll}
          />
        </TabsContent>

        <TabsContent value="org-chart">
          <OrgChartTab
            canManageStaff={permissions.canManageStaff}
            staff={staff}
            onRefresh={refreshAll}
          />
        </TabsContent>

        <TabsContent value="roles">
          <RolesMatrixTab
            canManageRoles={permissions.canManageRoles}
            roles={roles}
            onRefresh={refreshAll}
          />
        </TabsContent>

        {showSecurityTab && (
          <TabsContent value="security">
            <SecurityTab
              timeZone={timeZone}
              detectedIp={detectedIp}
              canManageSecurity={permissions.canManageSecurity}
              canReadAudit={permissions.canReadAudit}
              ipAllowlist={ipAllowlist}
              auditLogs={auditLogs}
              onRefresh={refreshAll}
            />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
