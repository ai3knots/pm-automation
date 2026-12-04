import { getClientConsent, recordConsent } from "@/server/consent";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getClientConsent(db, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  recordConsent(db, staff, params.id, await body()),
);
