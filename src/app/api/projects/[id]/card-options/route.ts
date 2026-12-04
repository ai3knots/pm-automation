import { route } from "@/server/route";
import { getCardOptions } from "@/server/tasks";

export const GET = route(({ db, staff, params }) => getCardOptions(db, staff, params.id));
