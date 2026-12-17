import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { RevenueAnalyticsView } from "@/components/analytics/revenue-analytics-view";
import { getDb } from "@/db";
import { dateIn } from "@/lib/dates";
import { getRevenueAnalytics } from "@/server/analytics/revenue";
import { listBrands, listPaymentModes } from "@/server/brands";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = {
  title: "Revenue Analytics",
};

type Preset = "this_month" | "last_30d" | "quarter" | "ytd" | "all";

function singleParam(val: string | string[] | undefined): string | undefined {
  return typeof val === "string" && val.trim() ? val.trim() : undefined;
}

function defaultRangeForPreset(preset: Preset, timeZone: string): { from?: string; to?: string } {
  if (preset === "all") return {};
  const today = dateIn(timeZone, new Date());
  const [y, m, d] = today.split("-").map(Number);

  if (preset === "this_month") {
    return { from: `${y}-${String(m).padStart(2, "0")}-01`, to: today };
  }
  if (preset === "last_30d") {
    const dt = new Date(Date.UTC(y, m - 1, d - 29));
    return { from: dt.toISOString().slice(0, 10), to: today };
  }
  if (preset === "quarter") {
    const qStart = Math.floor((m - 1) / 3) * 3 + 1;
    return { from: `${y}-${String(qStart).padStart(2, "0")}-01`, to: today };
  }
  return { from: `${y}-01-01`, to: today };
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireStaff("projects.financials.read");
  const sp = await searchParams;
  const timeZone = businessTimeZone();

  const rawPreset = singleParam(sp.preset);
  const preset: Preset =
    rawPreset === "this_month" ||
    rawPreset === "last_30d" ||
    rawPreset === "quarter" ||
    rawPreset === "ytd" ||
    rawPreset === "all"
      ? rawPreset
      : "this_month";

  const presetRange = defaultRangeForPreset(preset, timeZone);
  const from = singleParam(sp.from) ?? presetRange.from;
  const to = singleParam(sp.to) ?? presetRange.to;
  const brandId = singleParam(sp.brandId);
  const paymentModeId = singleParam(sp.paymentModeId);
  const rawGranularity = singleParam(sp.granularity);
  const granularity =
    rawGranularity === "week" || rawGranularity === "month" ? rawGranularity : "day";

  const db = getDb();
  const [initialData, brands, paymentModes] = await Promise.all([
    getRevenueAnalytics(db, staff, {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(brandId ? { brandId } : {}),
      ...(paymentModeId ? { paymentModeId } : {}),
      granularity,
    }),
    listBrands(db),
    listPaymentModes(db),
  ]);

  return (
    <RevenueAnalyticsView
      initialData={initialData}
      brands={brands.map((b) => ({ id: b.id, name: b.name, color: b.color }))}
      paymentModes={paymentModes.map((m) => ({
        id: m.id,
        name: m.name,
        processorType: m.processorType,
      }))}
      initialFilters={{
        preset,
        from,
        to,
        brandId,
        paymentModeId,
        granularity,
      }}
      timeZone={timeZone}
    />
  );
}
