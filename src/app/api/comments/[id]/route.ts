import { deleteComment } from "@/server/comments";
import { route } from "@/server/route";

// The service lets only the author or an account manager delete.
export const DELETE = route(({ db, staff, params }) => deleteComment(db, staff, params.id), {
  access: "anyone",
});
