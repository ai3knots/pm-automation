import { previewAgentContext } from "@/server/agent/context";
import { route } from "@/server/route";

// For signed-in staff to check wording. Agents get their own way in.
export const GET = route(({ db, params }) => previewAgentContext(db, params.id));
