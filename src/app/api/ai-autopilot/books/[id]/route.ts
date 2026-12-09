import { setHandsOff } from "@/server/ai/autopilot";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  setHandsOff(db, staff, params.id, await body()),
);
