import { approveSpokenPromises } from "@/server/handoff";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  approveSpokenPromises(db, staff, params.id, await body()),
);
