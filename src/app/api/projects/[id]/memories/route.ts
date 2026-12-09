import { listMemories } from "@/server/agent/memory";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => listMemories(db, params.id));
