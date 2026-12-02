import { fillFromBrief, previewBriefFill } from "@/server/brief-fill";
import { route } from "@/server/route";

// GET shows what would happen. POST fills the empty book details.
export const GET = route(({ db, params }) => previewBriefFill(db, params.id, params.type));
export const POST = route(({ db, staff, params }) =>
  fillFromBrief(db, staff, params.id, params.type),
);
