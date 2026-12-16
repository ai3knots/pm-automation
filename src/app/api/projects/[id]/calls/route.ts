import { route } from "@/server/route";
import { listProjectCalls, scheduleCall } from "@/server/scheduled-calls";

export const GET = route(({ db, staff, params }) => listProjectCalls(db, staff, params.id));

// The worker still checks the allowlist, readiness and call hours when it is due.
export const POST = route(async ({ db, staff, params, body }) =>
  scheduleCall(db, staff, params.id, await body()),
);
