import { listFormResponses } from "@/server/forms";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => listFormResponses(db, staff, params.id));
