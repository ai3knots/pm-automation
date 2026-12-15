import { listKnowledge, saveKnowledge } from "@/server/knowledge";
import { route } from "@/server/route";

export const GET = route(({ db }) => listKnowledge(db));
export const POST = route(async ({ db, staff, body }) => {
  await saveKnowledge(db, staff, await body());
  return { saved: true };
});
