import { getHandoff, saveHandoff } from "@/server/handoff";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getHandoff(db, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  saveHandoff(db, staff, params.id, await body()),
);
