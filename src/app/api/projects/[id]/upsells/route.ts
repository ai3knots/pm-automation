import { createUpsellDeal } from "@/server/deals";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params, body }) => {
    const raw = (await body()) as Record<string, unknown>;
    return createUpsellDeal(db, staff, params.id, raw);
  },
  { require: "projects.financials.read" },
);
