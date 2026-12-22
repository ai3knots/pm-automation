import { getSessionDetail } from "@/server/agent/console";
import { changeSession } from "@/server/agent/sessions";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => getSessionDetail(db, staff, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  changeSession(db, staff, params.id, await body()),
);
