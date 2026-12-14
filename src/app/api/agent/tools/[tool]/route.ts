// For voice platforms only. Staff screens never call this.
import { after } from "next/server";

import { getDb } from "@/db";
import { handleAgentRequest } from "@/server/agent/http";
import { defaultServices } from "@/server/agent/services";

export async function POST(request: Request, context: RouteContext<"/api/agent/tools/[tool]">) {
  const { tool } = await context.params;
  // Background work a tool started (reading a file, say) carries on after the reply.
  const services = defaultServices(process.env, (work) => after(work.catch(() => {})));
  return handleAgentRequest(getDb, request, tool, { services });
}
