"use client";

import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Receipt } from "lucide-react";
import { useMemo, useState } from "react";

import { EmptyState } from "@/components/layout/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { dateIn } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

import type { DealListRow, StaffMemberOption } from "./deal-drawer";
import { RecordPaymentDrawer } from "./record-payment-drawer";

export type InstallmentDueRow = {
  id: string;
  dealId: string;
  dealNumber: string;
  dealTitle: string;
  clientName: string;
  amountCents: number;
  dueDate: string | null;
};

export function InstallmentsTab({
  initialInstallments,
  deals,
  paymentModes,
  staffList,
  timeZone,
}: {
  initialInstallments: InstallmentDueRow[];
  deals: DealListRow[];
  paymentModes: { id: string; name: string }[];
  staffList: StaffMemberOption[];
  timeZone?: string;
}) {
  const [selected, setSelected] = useState<InstallmentDueRow | null>(null);

  const query = useQuery({
    queryKey: ["installments"],
    queryFn: () => api<InstallmentDueRow[]>("/payments?dueOnly=true"),
    initialData: initialInstallments,
  });

  const dealsQuery = useQuery({
    queryKey: ["deals"],
    queryFn: () => api<DealListRow[]>("/deals"),
    initialData: deals,
  });

  const resolvedTimeZone = useMemo(
    () => timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    [timeZone],
  );
  const today = dateIn(resolvedTimeZone, new Date());

  if (query.data.length === 0) {
    return (
      <EmptyState
        icon={CalendarClock}
        title="No scheduled installments due."
        description="Upcoming and overdue client installments will appear here."
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="divide-y overflow-hidden rounded-xl border bg-card">
        {query.data.map((item) => {
          const overdue = Boolean(item.dueDate && item.dueDate < today);
          return (
            <div
              key={item.id}
              className={cn(
                "flex flex-wrap items-center justify-between gap-4 p-4 text-sm",
                overdue && "bg-destructive/5",
              )}
            >
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium tabular-nums">{item.dealNumber}</span>
                  <span className="text-muted-foreground">·</span>
                  <span className="font-medium">{item.clientName}</span>
                  {overdue && (
                    <Badge variant="destructive" className="text-[11px]">
                      Overdue
                    </Badge>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">
                  {item.dealTitle} · Due{" "}
                  <span className="tabular-nums">{item.dueDate ?? "—"}</span>
                </span>
              </div>

              <div className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">
                  {formatMoney(item.amountCents)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => setSelected(item)}
                >
                  <Receipt className="size-3.5" aria-hidden="true" />
                  Record receipt
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {selected && (
        <RecordPaymentDrawer
          open={Boolean(selected)}
          onOpenChange={(o) => {
            if (!o) setSelected(null);
          }}
          deals={dealsQuery.data}
          paymentModes={paymentModes}
          staffList={staffList}
          defaultDealId={selected.dealId}
          defaultAmountCents={selected.amountCents}
          defaultFulfillsPaymentId={selected.id}
        />
      )}
    </div>
  );
}
