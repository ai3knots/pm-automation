import { createDeal, listDeals } from "@/server/deals";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff, query }) =>
    listDeals(db, staff, {
      brandId: query.get("brandId") ?? undefined,
      kind: (query.get("kind") as "front_sale" | "upsell" | "renewal" | null) ?? undefined,
      status:
        (query.get("status") as "draft" | "closed_won" | "cancelled" | "void" | null) ?? undefined,
      handoffStatus:
        (query.get("handoffStatus") as
          | "not_required"
          | "pending_pm"
          | "assigned"
          | "provisioned"
          | null) ?? undefined,
      clientId: query.get("clientId") ?? undefined,
      projectId: query.get("projectId") ?? undefined,
    }),
  { require: "projects.financials.read" },
);

export const POST = route(
  async ({ db, staff, body }) => createDeal(db, staff, await body()),
  { require: "projects.financials.read" },
);
