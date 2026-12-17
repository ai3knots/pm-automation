"use client";

import { Bot, Building2, CreditCard, FileText, Mail, ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";

import { PageHeader } from "@/components/layout/page-header";
import { AiTracesTab } from "@/components/settings/ai-traces-tab";
import { AuditTab } from "@/components/settings/audit-tab";
import { BrandsTab } from "@/components/settings/brands-tab";
import { MailboxesTab } from "@/components/settings/mailboxes-tab";
import { PaymentModesTab } from "@/components/settings/payment-modes-tab";
import { TemplatesTab } from "@/components/settings/templates-tab";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const SETTINGS_TABS = [
  { id: "brands", label: "Brands", icon: Building2 },
  { id: "payment-modes", label: "Payment Modes & Sources", icon: CreditCard },
  { id: "mailboxes", label: "Mailboxes", icon: Mail },
  { id: "templates", label: "Email Templates", icon: FileText },
  { id: "ai", label: "AI Governance", icon: Bot },
  { id: "security", label: "Login Audit", icon: ShieldCheck },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

const VALID_TABS = new Set<string>(SETTINGS_TABS.map((t) => t.id));

export function SettingsConsole({
  initialTab,
  timeZone,
}: {
  initialTab: SettingsTabId;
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
        description="Manage publishing brands, payment modes, mailboxes, email templates, AI harness traces, and audit logs."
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
        <TabsContent value="payment-modes">
          <PaymentModesTab />
        </TabsContent>
        <TabsContent value="mailboxes">
          <MailboxesTab timeZone={timeZone} />
        </TabsContent>
        <TabsContent value="templates">
          <TemplatesTab />
        </TabsContent>
        <TabsContent value="ai">
          <AiTracesTab timeZone={timeZone} />
        </TabsContent>
        <TabsContent value="security">
          <AuditTab timeZone={timeZone} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
