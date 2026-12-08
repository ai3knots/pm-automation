import { approveComplimentary } from "@/server/revision-work";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  approveComplimentary(db, staff, params.id, await body()),
);
