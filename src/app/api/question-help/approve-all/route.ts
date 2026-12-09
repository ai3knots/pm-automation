import { approveAllHelpDrafts } from "@/server/agent/help";
import { route } from "@/server/route";

export const POST = route(({ db, staff }) => approveAllHelpDrafts(db, staff));
