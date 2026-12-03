import { updateConcern } from "@/server/health";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  updateConcern(db, staff, params.id, await body()),
);
