import { getProjectHealth, recordHealth } from "@/server/health";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getProjectHealth(db, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  recordHealth(db, staff, params.id, await body()),
);
