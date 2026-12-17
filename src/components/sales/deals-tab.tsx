"use client";

import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import {
  type CommercialColumnDef,
  CommercialGrid,
  type GridDatePreset,
  matchesDatePreset,
} from "@/components/grid/commercial-grid";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";

import { DealDrawer, type DealListRow, type StaffMemberOption } from "./deal-drawer";

export function DealsTab({
  initialDeals,
  brands,
  staffList,
}: {
  initialDeals: DealListRow[];
  brands: { id: string; name: string }[];
  staffList: StaffMemberOption[];
}) {
  const searchParams = useSearchParams();
  const [search, setSearch] = useState(() => searchParams.get("q") ?? "");
  const [datePreset, setDatePreset] = useState<GridDatePreset>(
    () => (searchParams.get("date") as GridDatePreset) || "all",
  );
  const [brandId, setBrandId] = useState(() => searchParams.get("brandId") ?? "");
  const [selectedDealId, setSelectedDealId] = useState<string | null>(null);

  const dealsQuery = useQuery({
    queryKey: ["deals"],
    queryFn: () => api<DealListRow[]>("/deals"),
    initialData: initialDeals,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dealsQuery.data.filter((d) => {
      if (brandId && d.brandId !== brandId) return false;
      if (!matchesDatePreset(d.closedAt, datePreset)) return false;
      if (q) {
        const hay = `${d.dealNumber} ${d.title} ${d.clientName} ${d.brandName} ${d.sellerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dealsQuery.data, brandId, datePreset, search]);

  const totals = useMemo(() => {
    let gross = 0;
    let collected = 0;
    let paid = 0;
    let owed = 0;
    for (const d of filtered) {
      gross += d.grossAmountCents;
      collected += d.approvedCollectedCents;
      paid += d.approvedPaidCents;
      owed += d.owedCents;
    }
    return { gross, collected, paid, owed };
  }, [filtered]);

  const columns = useMemo<CommercialColumnDef<DealListRow>[]>(
    () => [
      {
        id: "dealNumber",
        accessorKey: "dealNumber",
        header: "Deal",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium tabular-nums">{row.original.dealNumber}</span>
            <span className="text-xs text-muted-foreground">{row.original.title}</span>
          </div>
        ),
        meta: {
          footer: () => <span className="tabular-nums">{filtered.length} deals</span>,
        },
      },
      {
        id: "clientName",
        accessorKey: "clientName",
        header: "Client",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span>{row.original.clientName}</span>
            <span className="text-xs text-muted-foreground">{row.original.brandName}</span>
          </div>
        ),
      },
      {
        id: "sellerName",
        accessorKey: "sellerName",
        header: "Seller",
      },
      {
        id: "grossAmountCents",
        accessorKey: "grossAmountCents",
        header: "Gross",
        cell: ({ row }) => formatMoney(row.original.grossAmountCents),
        meta: {
          align: "right",
          numeric: true,
          footer: () => formatMoney(totals.gross),
        },
      },
      {
        id: "approvedPaidCents",
        accessorKey: "approvedPaidCents",
        header: "Approved paid",
        cell: ({ row }) => formatMoney(row.original.approvedPaidCents),
        meta: {
          align: "right",
          numeric: true,
          footer: () => formatMoney(totals.paid),
        },
      },
      {
        id: "owedCents",
        accessorKey: "owedCents",
        header: "Remaining",
        cell: ({ row }) => formatMoney(row.original.owedCents),
        meta: {
          align: "right",
          numeric: true,
          footer: () => formatMoney(totals.owed),
        },
      },
      {
        id: "balanceState",
        accessorKey: "balanceState",
        header: "Billing",
        cell: ({ row }) => {
          const s = row.original.balanceState;
          return (
            <Badge
              variant={s === "paid" ? "secondary" : s === "owed" ? "outline" : "default"}
              className="text-xs capitalize"
            >
              {s}
            </Badge>
          );
        },
      },
      {
        id: "handoffStatus",
        accessorKey: "handoffStatus",
        header: "Handoff",
        cell: ({ row }) => (
          <Badge variant="outline" className="text-xs">
            {row.original.handoffStatus.replace("_", " ")}
          </Badge>
        ),
      },
    ],
    [filtered.length, totals],
  );

  const exportUrl = (format: "csv" | "xlsx") => {
    const params = new URLSearchParams({ format });
    if (brandId) params.set("brandId", brandId);
    return `/api/exports/deals?${params.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <CommercialGrid
        gridName="deals"
        data={filtered}
        columns={columns}
        searchPlaceholder="Search deal #, client, seller…"
        searchValue={search}
        onSearchChange={setSearch}
        datePreset={datePreset}
        onDatePresetChange={setDatePreset}
        brandOptions={brands.map((b) => ({ value: b.id, label: b.name }))}
        brandValue={brandId}
        onBrandChange={setBrandId}
        onRowClick={(deal) => setSelectedDealId(deal.id)}
        currentFilters={{ q: search, date: datePreset, brandId }}
        onApplySavedFilters={(filters) => {
          const nextQ = typeof filters.q === "string" ? filters.q : "";
          const nextDate =
            typeof filters.date === "string" ? (filters.date as GridDatePreset) : "all";
          const nextBrandId = typeof filters.brandId === "string" ? filters.brandId : "";
          setSearch(nextQ);
          setDatePreset(nextDate);
          setBrandId(nextBrandId);
          setAddress({
            q: nextQ,
            date: nextDate === "all" ? "" : nextDate,
            brandId: nextBrandId,
          });
        }}
        toolbarActions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 text-xs">
                <Download className="size-3.5" data-icon="inline-start" aria-hidden="true" />
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem asChild>
                  <a href={exportUrl("csv")}>Export CSV</a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={exportUrl("xlsx")}>Export XLSX</a>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <DealDrawer
        dealId={selectedDealId}
        open={Boolean(selectedDealId)}
        onOpenChange={(o) => {
          if (!o) setSelectedDealId(null);
        }}
        staffList={staffList}
      />
    </div>
  );
}
