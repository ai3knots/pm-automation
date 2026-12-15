import { deleteComment, updateComment } from "@/server/comments";
import { route } from "@/server/route";

// The service lets only the author edit, and the author or an account manager delete.
export const PATCH = route(
  async ({ db, staff, params, body }) => updateComment(db, staff, params.id, await body()),
  { access: "anyone" },
);

export const DELETE = route(({ db, staff, params }) => deleteComment(db, staff, params.id), {
  access: "anyone",
});
