import { route } from "@/server/route";
import { listTimeline, logInteraction } from "@/server/timeline";

// No update or delete: a correction is a new entry.
export const GET = route(({ db, params }) => listTimeline(db, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  logInteraction(db, staff, params.id, await body()),
);
