import { route } from "@/server/route";
import { acceptUpsellAddendum } from "@/server/upsell-addendum";

export const POST = route(async ({ db, staff, params }) => {
  await acceptUpsellAddendum(db, staff, params.id, params.dealId);
  return { ok: true };
});
