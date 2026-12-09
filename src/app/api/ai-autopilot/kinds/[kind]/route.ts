import { setMode } from "@/server/ai/autopilot";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  setMode(db, staff, params.kind, await body()),
);
