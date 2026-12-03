import { startSimulatedSession } from "@/server/agent/sessions";
import { route } from "@/server/route";

// Admins only. The token is returned once and cannot be read again.
export const POST = route(async ({ db, staff, body }) =>
  startSimulatedSession(db, staff, await body()),
);
