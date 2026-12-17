import type { Metadata } from "next";
import { Suspense } from "react";

import { requireStaff } from "@/auth/session";
import { SettingsConsole, type SettingsTabId } from "@/components/settings/settings-console";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Settings" };

const VALID_TABS = new Set<string>([
  "brands",
  "payment-modes",
  "mailboxes",
  "templates",
  "ai",
  "security",
]);

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireStaff("agent.admin");
  const { tab } = await searchParams;
  const initialTab: SettingsTabId = tab && VALID_TABS.has(tab) ? (tab as SettingsTabId) : "brands";
  return (
    <Suspense fallback={null}>
      <SettingsConsole initialTab={initialTab} timeZone={businessTimeZone()} />
    </Suspense>
  );
}
