import { openPrivate } from "@/server/forms";
import { route } from "@/server/route";

// A POST, because looking is recorded.
export const POST = route(({ db, staff, params }) =>
  openPrivate(db, staff, params.id, params.responseId),
);
