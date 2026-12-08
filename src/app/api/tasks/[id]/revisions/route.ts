import { getRevisions } from "@/server/revision-work";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => getRevisions(db, staff, params.id));
