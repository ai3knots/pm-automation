import { getAgentConsole } from "@/server/agent/console";
import { route } from "@/server/route";

export const GET = route(({ db }) => getAgentConsole(db), { require: "agent.admin" });
