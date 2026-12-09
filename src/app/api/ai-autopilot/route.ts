import { setMaster } from "@/server/ai/autopilot";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, body }) => setMaster(db, staff, await body()));
