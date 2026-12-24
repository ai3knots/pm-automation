import type { Metadata } from "next";
import { Suspense } from "react";

import { requireStaff } from "@/auth/session";
import { SettingsConsole, type SettingsTabId } from "@/components/settings/settings-console";
import { isAdmin } from "@/lib/roles";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Settings" };

const VALID_TABS = new Set<string>(["brands", "mailboxes", "ai", "knowledge", "erp", "logs", "security"]);

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const [staff, { tab }] = await Promise.all([requireStaff("agent.admin"), searchParams]);
  const initialTab: SettingsTabId = tab && VALID_TABS.has(tab) ? (tab as SettingsTabId) : "brands";
  return (
    <Suspense fallback={null}>
      <SettingsConsole initialTab={initialTab} isAdmin={isAdmin(staff.role)} timeZone={businessTimeZone()} />
    </Suspense>
  );
}
