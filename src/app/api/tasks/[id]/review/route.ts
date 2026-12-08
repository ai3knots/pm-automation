import { reviewClientWork } from "@/server/reviews";
import { route } from "@/server/route";

// One endpoint for submit, approve, return and send. History is only added to.
export const POST = route(async ({ db, staff, params, body }) =>
  reviewClientWork(db, staff, params.id, await body()),
);
