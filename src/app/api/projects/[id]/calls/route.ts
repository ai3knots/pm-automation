import { route } from "@/server/route";
import { listProjectCalls, scheduleCall } from "@/server/scheduled-calls";

export const GET = route(({ db, staff, params }) => listProjectCalls(db, staff, params.id));

// The worker still checks readiness when it is due, and call hours unless it was asked for now.
export const POST = route(async ({ db, staff, params, body }) =>
  scheduleCall(db, staff, params.id, await body()),
);
