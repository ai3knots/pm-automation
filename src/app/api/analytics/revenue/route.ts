import { getRevenueAnalytics } from "@/server/analytics/revenue";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, query }) =>
    getRevenueAnalytics(db, staff, {
      ...(query.get("from") ? { from: query.get("from") } : {}),
      ...(query.get("to") ? { to: query.get("to") } : {}),
      ...(query.get("brandId") ? { brandId: query.get("brandId") } : {}),
      ...(query.get("paymentModeId") ? { paymentModeId: query.get("paymentModeId") } : {}),
      ...(query.get("kind") ? { kind: query.get("kind") } : {}),
      ...(query.get("granularity") ? { granularity: query.get("granularity") } : {}),
    }),
  { require: "projects.financials.read" },
);
