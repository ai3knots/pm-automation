import { approveAllKnowledge } from "@/server/knowledge";
import { route } from "@/server/route";

export const POST = route(({ db, staff }) => approveAllKnowledge(db, staff));
