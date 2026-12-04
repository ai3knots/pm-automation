import { addComment } from "@/server/comments";
import { route } from "@/server/route";

// Anyone who can read the card may comment on it. The service checks that.
export const POST = route(
  async ({ db, staff, params, body }) => addComment(db, staff, params.id, await body()),
  { access: "anyone" },
);
