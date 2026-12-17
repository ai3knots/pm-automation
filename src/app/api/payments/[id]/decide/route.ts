import { decidePayment } from "@/server/payments";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params, body }) => decidePayment(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);
