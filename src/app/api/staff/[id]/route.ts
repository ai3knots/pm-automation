import { route } from "@/server/route";
import { updateStaff } from "@/server/staff";

export const PATCH = route(async ({ db, staff, params, body }) =>
  updateStaff(db, staff, params.id, await body()),
);
