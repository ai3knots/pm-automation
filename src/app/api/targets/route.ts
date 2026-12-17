import { route } from "@/server/route";
import { createSalesTarget, listSalesTargets } from "@/server/targets";

export const GET = route(
  ({ db, staff, query }) =>
    listSalesTargets(db, staff, {
      periodStart: query.get("periodStart") ?? undefined,
      periodEnd: query.get("periodEnd") ?? undefined,
      scope:
        (query.get("scope") as "individual" | "team" | "brand" | "company" | null) ?? undefined,
    }),
  { require: "projects.financials.read" },
);

export const POST = route(
  async ({ db, staff, body }) => createSalesTarget(db, staff, await body()),
  { require: "projects.financials.read" },
);
