import { getInbox } from "@/server/agent/inbox";
import { route } from "@/server/route";

export const GET = route(({ db, staff }) => getInbox(db, staff));
