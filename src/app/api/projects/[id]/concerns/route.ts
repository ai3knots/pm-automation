import { raiseConcern } from "@/server/health";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  raiseConcern(db, staff, params.id, await body()),
);
