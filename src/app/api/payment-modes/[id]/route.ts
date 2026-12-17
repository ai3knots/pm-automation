import { getPaymentMode, updatePaymentMode } from "@/server/brands";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getPaymentMode(db, params.id), { require: "authenticated" });

export const PATCH = route(
  async ({ db, staff, params, body }) => updatePaymentMode(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);
