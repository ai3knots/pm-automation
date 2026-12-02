import { route } from "@/server/route";
import { updateVersion } from "@/server/versions";

// No delete: versions are history.
export const PATCH = route(async ({ db, staff, params, body }) => {
  await updateVersion(db, staff, params.id, await body());
  return { saved: true };
});
