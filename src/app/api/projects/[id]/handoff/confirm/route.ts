import { confirmHandoff } from "@/server/handoff";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  confirmHandoff(db, staff, params.id, await body().catch(() => ({}))),
);
