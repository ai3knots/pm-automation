// The door for voice platforms. No staff cookie counts here: a call needs the
// platform's secret, which proves the platform, and a session token, which says
// which one conversation and so which one project.
import { createHash, timingSafeEqual } from "node:crypto";

import type { Db } from "../../db/client";
import { AppError } from "../errors";
import { callTool } from "./dispatch";
import type { AgentServices } from "./services";
import { agentsEnabled, type AgentEnv } from "./settings";

const MIN_SECRET = 32;
const MAX_BODY = 20_000;

const digest = (text: string) => createHash("sha256").update(text).digest();

export function secretMatches(given: string | null, env: AgentEnv = process.env as AgentEnv) {
  const expected = env.AGENT_PLATFORM_SECRET ?? "";
  // A missing or short secret refuses everyone, rather than letting anyone in.
  if (expected.length < MIN_SECRET || !given) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

export async function handleAgentRequest(
  db: () => Db,
  request: Request,
  tool: string,
  options: { env?: AgentEnv; now?: Date; services?: AgentServices } = {},
) {
  try {
    if (!secretMatches(request.headers.get("x-agent-secret"), options.env)) {
      // Not recorded in the database, so a stranger cannot fill it.
      console.warn("Refused an agent call without the platform secret");
      throw new AppError(401, "Not allowed");
    }
    // Lets a platform check the way through without a session. Touches nothing.
    if (tool === "ping") {
      return Response.json({ result: { agentsEnabled: agentsEnabled(options.env) } });
    }
    const text = await request.text();
    if (text.length > MAX_BODY) throw new AppError(400, "The request is too large");
    let input: unknown;
    try {
      input = text ? JSON.parse(text) : {};
    } catch {
      // Left undefined, which no tool accepts, so the refusal is recorded.
    }
    const token = request.headers.get("x-agent-session");
    const conversation = request.headers.get("x-agent-conversation");
    const result = await callTool(db(), { token, tool, input, conversation }, {
      ...options,
      // The services were built for the real environment; a test's own env wins.
      services: options.services && !options.env ? options.services : undefined,
    });
    return Response.json({ result });
  } catch (error) {
    if (error instanceof AppError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error(error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
