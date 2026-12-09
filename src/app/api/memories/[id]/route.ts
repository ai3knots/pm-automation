import { removeMemory } from "@/server/agent/memory";
import { route } from "@/server/route";

export const DELETE = route(async ({ db, staff, params }) => {
  await removeMemory(db, staff, params.id);
  return { removed: true };
});
