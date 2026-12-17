import { createPaymentMode, listPaymentModes } from "@/server/brands";
import { route } from "@/server/route";

export const GET = route(
  ({ db, query }) =>
    listPaymentModes(db, {
      includeInactive: query.get("includeInactive") === "true",
      brandId: query.get("brandId") ?? undefined,
    }),
  { require: "authenticated" },
);

export const POST = route(
  async ({ db, staff, body }) => createPaymentMode(db, staff, await body()),
  { require: "projects.financials.read" },
);
