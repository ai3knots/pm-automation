import { getDoNotCall, setDoNotCall } from "@/server/do-not-call";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getDoNotCall(db, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  setDoNotCall(db, staff, params.id, await body()),
);
