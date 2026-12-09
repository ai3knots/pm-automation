import { changeScheduledCall } from "@/server/ai/autopilot";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  changeScheduledCall(db, staff, params.id, await body()),
);
