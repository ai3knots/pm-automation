import { undoAiAction } from "@/server/ai/actions";
import { route } from "@/server/route";

export const POST = route(async ({ db, staff, params }) => {
  await undoAiAction(db, staff, params.id);
  return { undone: true };
});
