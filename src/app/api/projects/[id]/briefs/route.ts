import { listBriefs } from "@/server/briefs";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => listBriefs(db, params.id));
