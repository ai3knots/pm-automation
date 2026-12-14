// ElevenLabs asks this as an inbound call connects: who is calling, and what June should
// know. For the voice platform only. Answers "not connected" unless INBOUND_CALLS_ENABLED.
import { getDb } from "@/db";
import { AppError } from "@/server/errors";
import { secretMatches } from "@/server/agent/http";
import { answerInbound } from "@/server/agent/inbound";

const MAX_BODY = 30_000;

export async function POST(request: Request) {
  if (!secretMatches(request.headers.get("x-agent-secret"))) {
    console.warn("Refused an inbound call lookup without the platform secret");
    return Response.json({ error: "Not allowed" }, { status: 401 });
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: "The request is too large" }, { status: 413 });
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // Treated as an unknown caller.
  }
  try {
    return Response.json(await answerInbound(getDb(), body));
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
