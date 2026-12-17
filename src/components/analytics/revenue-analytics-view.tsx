"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock, DollarSign, TrendingDown, TrendingUp } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { dateIn } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { RevenueAnalyticsDto } from "@/server/analytics/revenue";

const RevenueChart = dynamic(
  () => import("./revenue-chart").then((m) => m.RevenueChart),
  {
    ssr: false,
    loading: () => <Skeleton className="h-72 w-full" />,
  },
);

export type AnalyticsFilterOption = {
  id: string;
  name: string;
  color?: string | null;
  processorType?: string;
};

type PresetKey = "this_month" | "last_30d" | "quarter" | "ytd" | "all";
type Granularity = "day" | "week" | "month";

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: "this_month", label: "This Month" },
  { key: "last_30d", label: "Last 30d" },
  { key: "quarter", label: "Quarter" },
  { key: "ytd", label: "YTD" },
  { key: "all", label: "All Time" },
];

function computePresetRange(preset: PresetKey, timeZone: string): { from?: string; to?: string } {
  if (preset === "all") return {};
  const todayStr = dateIn(timeZone, new Date());
  const [y, m, d] = todayStr.split("-").map(Number);

  if (preset === "this_month") {
    const mm = String(m).padStart(2, "0");
    return { from: `${y}-${mm}-01`, to: todayStr };
  }
  if (preset === "last_30d") {
    const dt = new Date(Date.UTC(y, m - 1, d - 29));
    return { from: dt.toISOString().slice(0, 10), to: todayStr };
  }
  if (preset === "quarter") {
    const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
    const mm = String(qStartMonth).padStart(2, "0");
    return { from: `${y}-${mm}-01`, to: todayStr };
  }
  return { from: `${y}-01-01`, to: todayStr };
}

export function RevenueAnalyticsView({
  initialData,
  brands,
  paymentModes,
  initialFilters,
  timeZone,
}: {
  initialData: RevenueAnalyticsDto;
  brands: AnalyticsFilterOption[];
  paymentModes: AnalyticsFilterOption[];
  initialFilters: {
    preset: PresetKey;
    from?: string;
    to?: string;
    brandId?: string;
    paymentModeId?: string;
    granularity: Granularity;
  };
  timeZone: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const preset = (searchParams.get("preset") as PresetKey | null) ?? initialFilters.preset;
  const from = searchParams.get("from") ?? initialFilters.from;
  const to = searchParams.get("to") ?? initialFilters.to;
  const brandId = searchParams.get("brandId") ?? initialFilters.brandId ?? "all";
  const paymentModeId = searchParams.get("paymentModeId") ?? initialFilters.paymentModeId ?? "all";
  const granularity =
    (searchParams.get("granularity") as Granularity | null) ?? initialFilters.granularity;

  const queryString = useMemo(() => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    if (brandId && brandId !== "all") qs.set("brandId", brandId);
    if (paymentModeId && paymentModeId !== "all") qs.set("paymentModeId", paymentModeId);
    qs.set("granularity", granularity);
    return qs.toString();
  }, [from, to, brandId, paymentModeId, granularity]);

  const analyticsQuery = useQuery({
    queryKey: ["analytics", "revenue", queryString],
    queryFn: () => api<RevenueAnalyticsDto>(`/analytics/revenue?${queryString}`),
    initialData:
      queryString ===
      (() => {
        const qs = new URLSearchParams();
        if (initialFilters.from) qs.set("from", initialFilters.from);
        if (initialFilters.to) qs.set("to", initialFilters.to);
        if (initialFilters.brandId) qs.set("brandId", initialFilters.brandId);
        if (initialFilters.paymentModeId) qs.set("paymentModeId", initialFilters.paymentModeId);
        qs.set("granularity", initialFilters.granularity);
        return qs.toString();
      })()
        ? initialData
        : undefined,
  });

  const updateUrl = (patch: {
    preset?: PresetKey;
    from?: string;
    to?: string;
    brandId?: string;
    paymentModeId?: string;
    granularity?: Granularity;
  }) => {
    const next = new URLSearchParams(searchParams.toString());
    const nextPreset = patch.preset ?? preset;
    next.set("preset", nextPreset);

    if ("from" in patch) {
      if (patch.from) next.set("from", patch.from);
      else next.delete("from");
    }
    if ("to" in patch) {
      if (patch.to) next.set("to", patch.to);
      else next.delete("to");
    }
    if ("brandId" in patch) {
      if (patch.brandId && patch.brandId !== "all") next.set("brandId", patch.brandId);
      else next.delete("brandId");
    }
    if ("paymentModeId" in patch) {
      if (patch.paymentModeId && patch.paymentModeId !== "all") {
        next.set("paymentModeId", patch.paymentModeId);
      } else {
        next.delete("paymentModeId");
      }
    }
    if (patch.granularity) {
      next.set("granularity", patch.granularity);
    }

    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const handlePresetChange = (nextPreset: PresetKey) => {
    const range = computePresetRange(nextPreset, timeZone);
    updateUrl({
      preset: nextPreset,
      from: range.from,
      to: range.to,
    });
  };

  const data = analyticsQuery.data ?? initialData;
  const { kpis, series, leaderboard, byBrand, byMode } = data;

  const chartData = useMemo(
    () =>
      series.map((pt) => ({
        bucket: pt.bucket,
        frontSale: pt.frontSaleCents / 100,
        upsell: pt.upsellCents / 100,
        net: pt.netCents / 100,
      })),
    [series],
  );

  const kpiCards = [
    {
      label: "Front Revenue",
      value: formatMoney(kpis.frontSaleCents),
      sub: "Approved initial deals",
      tone: "text-foreground",
      icon: DollarSign,
    },
    {
      label: "Upsell Revenue",
      value: formatMoney(kpis.upsellCents),
      sub: "Approved expansion & upsells",
      tone: "text-foreground",
      icon: TrendingUp,
    },
    {
      label: "Gross Revenue",
      value: formatMoney(kpis.grossCollectedCents),
      sub: `${kpis.approvedCount} approved payments`,
      tone: "text-foreground",
      icon: DollarSign,
    },
    {
      label: "Deductions",
      value: formatMoney(kpis.deductionsCents),
      sub: `Refunds ${formatMoney(kpis.refundCents)} · Fees ${formatMoney(kpis.processorFeeCents)}`,
      tone: "text-destructive",
      icon: TrendingDown,
    },
    {
      label: "Net Revenue",
      value: formatMoney(kpis.netCollectedCents),
      sub: "Collected after deductions",
      tone: "text-done",
      icon: TrendingUp,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Revenue Analytics"
        description="Track front sales, upsells, deductions, net collections, and rep attribution."
        actions={
          <Button variant="outline" asChild>
            <Link href="/sales?tab=payments&status=pending">
              <Clock className="size-4" data-icon="inline-start" aria-hidden="true" />
              <span>
                Pending Approvals ({kpis.pendingCount} · {formatMoney(kpis.pendingCents)})
              </span>
              <ArrowRight className="size-4" data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <ToggleGroup
            type="single"
            value={preset}
            onValueChange={(v) => {
              if (v) handlePresetChange(v as PresetKey);
            }}
            variant="outline"
            size="sm"
            aria-label="Date range preset"
          >
            {PRESETS.map((p) => (
              <ToggleGroupItem key={p.key} value={p.key}>
                {p.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <Select
            value={brandId}
            onValueChange={(val) => updateUrl({ brandId: val })}
          >
            <SelectTrigger className="w-44 bg-card" aria-label="Filter by brand">
              <SelectValue placeholder="All brands" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All brands</SelectItem>
                {brands.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            value={paymentModeId}
            onValueChange={(val) => updateUrl({ paymentModeId: val })}
          >
            <SelectTrigger className="w-48 bg-card" aria-label="Filter by payment mode">
              <SelectValue placeholder="All payment modes" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All payment modes</SelectItem>
                {paymentModes.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            value={granularity}
            onValueChange={(val) => updateUrl({ granularity: val as Granularity })}
          >
            <SelectTrigger className="w-32 bg-card" aria-label="Chart granularity">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="day">Daily</SelectItem>
                <SelectItem value="week">Weekly</SelectItem>
                <SelectItem value="month">Monthly</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          {analyticsQuery.isFetching && (
            <span
              aria-live="polite"
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Spinner className="size-3.5" />
              Updating…
            </span>
          )}
        </div>
      </PageHeader>

      <FormError error={analyticsQuery.error} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card key={card.label} className="gap-2 py-4">
              <CardHeader className="flex flex-row items-center justify-between px-4 pb-0">
                <CardDescription className="text-xs font-medium uppercase tracking-wide">
                  {card.label}
                </CardDescription>
                <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
              </CardHeader>
              <CardContent className="flex flex-col gap-1 px-4">
                <div className={cn("text-2xl font-semibold tabular-nums", card.tone)}>
                  {card.value}
                </div>
                <p className="text-xs text-muted-foreground">{card.sub}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {kpis.scheduledCount > 0 && (
        <Alert className="flex flex-wrap items-center justify-between gap-2">
          <AlertDescription className="flex items-center gap-2">
            <Badge variant="secondary">Scheduled</Badge>
            <span>
              {kpis.scheduledCount} upcoming installment{kpis.scheduledCount === 1 ? "" : "s"} totaling{" "}
              <span className="font-medium tabular-nums text-foreground">
                {formatMoney(kpis.scheduledCents)}
              </span>
            </span>
          </AlertDescription>
          <Link
            href="/sales?tab=installments"
            className="text-xs font-medium text-primary hover:underline"
          >
            Review in Sales →
          </Link>
        </Alert>
      )}

      <Section
        title="Revenue Over Time"
        description="Front sales and upsells stacked against net collected revenue."
      >
        {chartData.length === 0 ? (
          <EmptyState
            title="No revenue in this range."
            description="Adjust the date preset, brand, or payment mode filter to view trend data."
          />
        ) : (
          <RevenueChart data={chartData} />
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="Who Charged How Much"
          description="Approved payment splits attributed by sales rep."
        >
          {leaderboard.length === 0 ? (
            <EmptyState title="No attributed rep splits yet." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Rep</TableHead>
                  <TableHead className="text-right">Front</TableHead>
                  <TableHead className="text-right">Upsell</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Payments</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leaderboard.map((row) => (
                  <TableRow key={row.staffId}>
                    <TableCell className="font-medium">{row.staffName}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.frontSaleCents)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.upsellCents)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {formatMoney(row.totalCents)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.paymentCount}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section
          title="By Brand"
          description="Gross, deductions, and net collections across imprints."
        >
          {byBrand.length === 0 ? (
            <EmptyState title="No brand revenue in this range." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Brand</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">Deductions</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="text-right">Payments</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byBrand.map((row) => (
                  <TableRow key={row.brandId}>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="size-2.5 rounded-full"
                          style={{ backgroundColor: row.color ?? "var(--primary)" }}
                          aria-hidden="true"
                        />
                        {row.brandName}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.grossCents)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-destructive">
                      {formatMoney(row.deductionsCents)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums text-done">
                      {formatMoney(row.netCents)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.paymentCount}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
      </div>

      <Section
        title="By Payment Mode"
        description="Collections and processor fees by payment channel."
      >
        {byMode.length === 0 ? (
          <EmptyState title="No payment mode activity in this range." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payment Mode</TableHead>
                <TableHead>Processor</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Fees</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="text-right">Payments</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byMode.map((row) => (
                <TableRow key={row.paymentModeId}>
                  <TableCell className="font-medium">{row.modeName}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="capitalize">
                      {row.processorType.replaceAll("_", " ")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(row.grossCents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-destructive">
                    {formatMoney(row.feeCents)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-done">
                    {formatMoney(row.netCents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {row.paymentCount}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
}
