import { reviewDeliverable } from "@/server/reviews";
import { route } from "@/server/route";

// One endpoint for submit, approve, return and send. History is only added to.
export const POST = route(async ({ db, staff, params, body }) =>
  reviewDeliverable(db, staff, params.id, await body()),
);
