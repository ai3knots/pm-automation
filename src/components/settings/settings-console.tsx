"use client";

import { BookText, Bot, Building2, Cable, Mail, ScrollText, ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";

import { PageHeader } from "@/components/layout/page-header";
import { AiControlsTab, AiKnowledgeTab, AiLogsTab } from "@/components/settings/ai-tabs";
import { AuditTab } from "@/components/settings/audit-tab";
import { BrandsTab } from "@/components/settings/brands-tab";
import { ErpTab } from "@/components/settings/erp-tab";
import { MailboxesTab } from "@/components/settings/mailboxes-tab";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const SETTINGS_TABS = [
  { id: "brands", label: "Brands", icon: Building2 },
  { id: "mailboxes", label: "Mailboxes", icon: Mail },
  { id: "ai", label: "AI and calls", icon: Bot },
  { id: "knowledge", label: "Knowledge", icon: BookText },
  { id: "erp", label: "ERP", icon: Cable },
  { id: "logs", label: "Logs", icon: ScrollText },
  { id: "security", label: "Login audit", icon: ShieldCheck },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

const VALID_TABS = new Set<string>(SETTINGS_TABS.map((t) => t.id));

export function SettingsConsole({
  initialTab,
  isAdmin,
  timeZone,
}: {
  initialTab: SettingsTabId;
  isAdmin: boolean;
  timeZone: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab");
  const activeTab: SettingsTabId = rawTab && VALID_TABS.has(rawTab) ? (rawTab as SettingsTabId) : initialTab;

  const handleTabChange = (next: string) => {
    if (!VALID_TABS.has(next)) return;
    router.replace(`/settings?tab=${next}`, { scroll: false });
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Settings"
        description="Brands, mailboxes, what the AI and June may do and say, and the logs."
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex flex-col gap-6">
        <TabsList className="h-auto flex-wrap justify-start gap-1 p-1">
          {SETTINGS_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <TabsTrigger key={tab.id} value={tab.id} className="gap-1.5">
                <Icon data-icon="inline-start" aria-hidden="true" />
                <span>{tab.label}</span>
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="brands">
          <BrandsTab />
        </TabsContent>
        <TabsContent value="mailboxes">
          <MailboxesTab timeZone={timeZone} />
        </TabsContent>
        <TabsContent value="ai">
          <AiControlsTab isAdmin={isAdmin} timeZone={timeZone} />
        </TabsContent>
        <TabsContent value="knowledge">
          <AiKnowledgeTab isAdmin={isAdmin} />
        </TabsContent>
        <TabsContent value="erp">
          <ErpTab />
        </TabsContent>
        <TabsContent value="logs">
          <AiLogsTab timeZone={timeZone} />
        </TabsContent>
        <TabsContent value="security">
          <AuditTab timeZone={timeZone} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
