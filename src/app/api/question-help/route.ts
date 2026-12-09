import { listQuestionHelp, saveQuestionHelp } from "@/server/agent/help";
import { route } from "@/server/route";

export const GET = route(({ db }) => listQuestionHelp(db));
export const POST = route(async ({ db, staff, body }) => {
  await saveQuestionHelp(db, staff, await body());
  return { saved: true };
});
