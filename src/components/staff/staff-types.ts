import type { RoleDto } from "@/server/roles";
import type { StaffDirectoryDto } from "@/server/staff";

export type StaffConsoleProps = {
  selfId: string;
  timeZone: string;
  canManageStaff: boolean;
  initialStaff: StaffDirectoryDto[];
  roles: RoleDto[];
};
