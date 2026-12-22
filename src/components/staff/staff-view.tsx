"use client";

import { useCallback, useState } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import type { StaffDirectoryDto } from "@/server/staff";

import { StaffDirectoryTab } from "./staff-directory-tab";
import type { StaffConsoleProps } from "./staff-types";

export function StaffView({
  selfId,
  timeZone,
  canManageStaff,
  initialStaff,
  roles,
}: StaffConsoleProps) {
  const [staff, setStaff] = useState<StaffDirectoryDto[]>(initialStaff);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/staff");
    if (res.ok) setStaff(await res.json());
  }, []);

  const activeCount = staff.filter((s) => s.isActive).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Staff"
        description="Team accounts, their roles and who they report to."
        badges={<Badge variant="outline">{activeCount} active staff</Badge>}
      />
      <StaffDirectoryTab
        selfId={selfId}
        timeZone={timeZone}
        canManageStaff={canManageStaff}
        staff={staff}
        roles={roles}
        onRefresh={refresh}
      />
    </div>
  );
}
