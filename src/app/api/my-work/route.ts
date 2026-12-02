import { getMyWork } from "@/server/my-work";
import { route } from "@/server/route";

export const GET = route(({ db, staff }) => getMyWork(db, staff));
