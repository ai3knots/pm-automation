import { getCardPage } from "@/server/card-views";
import { route } from "@/server/route";
import { updateTask } from "@/server/tasks";

// Open to every role: the services decide who may see a card and what they may do to it.
export const GET = route(({ db, staff, params }) => getCardPage(db, staff, params.id), {
  access: "anyone",
});
export const PATCH = route(
  async ({ db, staff, params, body }) => updateTask(db, staff, params.id, await body()),
  { access: "anyone" },
);
