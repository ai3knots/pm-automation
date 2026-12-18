import { returnHandoff } from "@/server/handoff";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  returnHandoff(db, staff, params.id, await body()),
);
