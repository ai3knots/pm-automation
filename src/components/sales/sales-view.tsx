"use client";

import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";

import type { DealListRow, StaffMemberOption } from "./deal-drawer";
import { DealsTab } from "./deals-tab";
import { ImportWizardTab } from "./import-wizard-tab";
import { type InstallmentDueRow, InstallmentsTab } from "./installments-tab";
import { LeaderboardTab } from "./leaderboard-tab";
import { type PaymentListRow, PaymentsTab } from "./payments-tab";

type SalesTab = "deals" | "payments" | "installments" | "leaderboard" | "import";

export function SalesView({
  initialTab,
  initialDeals,
  initialPayments,
  initialInstallments,
  brands,
  paymentModes,
  staffList,
}: {
  initialTab: SalesTab;
  initialDeals: DealListRow[];
  initialPayments: PaymentListRow[];
  initialInstallments: InstallmentDueRow[];
  brands: { id: string; name: string }[];
  paymentModes: { id: string; name: string }[];
  staffList: StaffMemberOption[];
}) {
  const search = useSearchParams();
  const [tab, setTab] = useState<SalesTab>(
    () => (search.get("tab") as SalesTab) || initialTab,
  );

  const paymentsQuery = useQuery({
    queryKey: ["payments"],
    queryFn: () => api<PaymentListRow[]>("/payments"),
    initialData: initialPayments,
  });
  const installmentsQuery = useQuery({
    queryKey: ["installments"],
    queryFn: () => api<InstallmentDueRow[]>("/payments?dueOnly=true"),
    initialData: initialInstallments,
  });

  const pendingPaymentsCount = paymentsQuery.data.filter(
    (p) => p.approvalStatus === "pending",
  ).length;
  const dueInstallmentsCount = installmentsQuery.data.length;

  return (
    <div data-wide className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Sales & Billing"
        description="Deals ledger, payment approvals, scheduled installments, sales targets, and bulk imports."
      />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = v as SalesTab;
          setTab(next);
          setAddress({
            tab: next === "deals" ? "" : next,
            q: "",
            date: "",
            brandId: "",
            status: "",
          });
        }}
      >
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="deals">Deals Ledger</TabsTrigger>
          <TabsTrigger value="payments">
            Payments & Approvals
            {pendingPaymentsCount > 0 && (
              <Badge variant="secondary" className="ml-1.5 text-[11px] tabular-nums">
                {pendingPaymentsCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="installments">
            Installments Due
            {dueInstallmentsCount > 0 && (
              <Badge variant="secondary" className="ml-1.5 text-[11px] tabular-nums">
                {dueInstallmentsCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="leaderboard">Targets & Leaderboard</TabsTrigger>
          <TabsTrigger value="import">Bulk Import</TabsTrigger>
        </TabsList>

        <TabsContent value="deals" className="mt-4">
          <DealsTab initialDeals={initialDeals} brands={brands} staffList={staffList} />
        </TabsContent>

        <TabsContent value="payments" className="mt-4">
          <PaymentsTab
            initialPayments={initialPayments}
            deals={initialDeals}
            paymentModes={paymentModes}
            staffList={staffList}
          />
        </TabsContent>

        <TabsContent value="installments" className="mt-4">
          <InstallmentsTab
            initialInstallments={initialInstallments}
            deals={initialDeals}
            paymentModes={paymentModes}
            staffList={staffList}
          />
        </TabsContent>

        <TabsContent value="leaderboard" className="mt-4">
          <LeaderboardTab brands={brands} staffList={staffList} />
        </TabsContent>

        <TabsContent value="import" className="mt-4">
          <ImportWizardTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
