import { route } from "@/server/route";
import { getProjectStatus } from "@/server/status";

export const GET = route(({ db, params }) => getProjectStatus(db, params.id));
