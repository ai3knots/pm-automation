import { setFlowSwitch } from "@/server/agent/settings";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  setFlowSwitch(db, staff, params.flow, await body()),
);
