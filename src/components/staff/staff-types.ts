import type { IpAllowlistStateDto } from "@/server/ip-allowlist";
import type { RoleAdminDto } from "@/server/roles-admin";
import type { StaffDirectoryDto } from "@/server/staff";

export type StaffTab = "directory" | "org-chart" | "roles" | "security";

export type AuditLogEntryDto = {
  id: string;
  sequence: number | null;
  event: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  targetType: string | null;
  targetId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};

export type StaffPermissionsContext = {
  canManageStaff: boolean;
  canManageRoles: boolean;
  canReadAudit: boolean;
  canManageSecurity: boolean;
};

export type StaffConsoleProps = {
  selfId: string;
  timeZone: string;
  detectedIp: string | null;
  initialTab?: StaffTab;
  permissions: StaffPermissionsContext;
  initialStaff: StaffDirectoryDto[];
  initialRoles: RoleAdminDto[];
  initialAuditLogs: AuditLogEntryDto[];
  initialIpAllowlist: IpAllowlistStateDto | null;
};
