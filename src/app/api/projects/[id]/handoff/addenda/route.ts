import { listUpsellAddenda } from "@/server/upsell-addendum";
import { parseId } from "@/server/validation";
import { route } from "@/server/route";

export const GET = route(async ({ db, params }) => listUpsellAddenda(db, parseId(params.id)));
