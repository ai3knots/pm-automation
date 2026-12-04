import { getTaskBoard } from "@/server/card-views";
import { route } from "@/server/route";

// Open to every role: the service shows a project only to those on it.
export const GET = route(({ db, staff, params }) => getTaskBoard(db, staff, params.id), {
  access: "anyone",
});
