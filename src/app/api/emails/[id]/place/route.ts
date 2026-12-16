import { placeEmail } from "@/server/mail";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params, body }) =>
  placeEmail(db, staff, params.id, await body()),
);
