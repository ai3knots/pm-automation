import { route } from "@/server/route";
import { getLeaderboard } from "@/server/targets";

export const GET = route(
  ({ db, staff, query }) => {
    const now = new Date();
    const defaultStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const defaultEnd = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

    return getLeaderboard(db, staff, {
      team: (query.get("team") as "front_sales" | "upsales" | null) ?? undefined,
      periodStart: query.get("periodStart") ?? defaultStart,
      periodEnd: query.get("periodEnd") ?? defaultEnd,
      brandId: query.get("brandId") ?? undefined,
    });
  },
  { require: "projects.financials.read" },
);
