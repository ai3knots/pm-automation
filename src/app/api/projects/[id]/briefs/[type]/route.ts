import { saveBrief } from "@/server/briefs";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  saveBrief(db, staff, params.id, params.type, await body()),
);
