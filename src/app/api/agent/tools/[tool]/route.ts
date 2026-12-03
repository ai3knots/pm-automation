// For voice platforms only. Staff screens never call this.
import { getDb } from "@/db";
import { handleAgentRequest } from "@/server/agent/http";

export async function POST(request: Request, context: RouteContext<"/api/agent/tools/[tool]">) {
  const { tool } = await context.params;
  return handleAgentRequest(getDb, request, tool);
}
