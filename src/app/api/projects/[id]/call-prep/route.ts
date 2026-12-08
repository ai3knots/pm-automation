import { getCallPrep, saveCallPrep } from "@/server/call-prep";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => getCallPrep(db, staff, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  saveCallPrep(db, staff, params.id, await body()),
);
