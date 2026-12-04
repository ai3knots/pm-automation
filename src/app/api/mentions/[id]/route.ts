import { dismissMention } from "@/server/comments";
import { route } from "@/server/route";

// Each person sets aside only their own.
export const DELETE = route(({ db, staff, params }) => dismissMention(db, staff, params.id), {
  access: "anyone",
});
