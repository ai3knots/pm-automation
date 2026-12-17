"use client";

import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";

import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { formatMoney } from "@/lib/money";

export type RevenueChartPoint = {
  bucket: string;
  frontSale: number;
  upsell: number;
  net: number;
};

const CHART_CONFIG = {
  frontSale: {
    label: "Front Revenue",
    color: "var(--primary)",
  },
  upsell: {
    label: "Upsell Revenue",
    color: "var(--tint-teal)",
  },
  net: {
    label: "Net Revenue",
    color: "var(--done)",
  },
} satisfies ChartConfig;

const axisUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export function RevenueChart({ data }: { data: RevenueChartPoint[] }) {
  return (
    <ChartContainer config={CHART_CONFIG} className="h-72 w-full">
      <ComposedChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="bucket" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) => axisUsd.format(v)}
          width={72}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="text-muted-foreground">{name}</span>
                  <span className="font-mono font-medium tabular-nums">
                    {formatMoney(Math.round(Number(value) * 100))}
                  </span>
                </div>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          dataKey="frontSale"
          name="Front Revenue"
          stackId="gross"
          fill="var(--color-frontSale)"
          radius={[0, 0, 0, 0]}
        />
        <Bar
          dataKey="upsell"
          name="Upsell Revenue"
          stackId="gross"
          fill="var(--color-upsell)"
          radius={[4, 4, 0, 0]}
        />
        <Line
          type="monotone"
          dataKey="net"
          name="Net Revenue"
          stroke="var(--color-net)"
          strokeWidth={2}
          dot={false}
        />
      </ComposedChart>
    </ChartContainer>
  );
}
