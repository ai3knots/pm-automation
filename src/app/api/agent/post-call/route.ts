// ElevenLabs' word that a call has finished. For the voice platform only.
import { getDb } from "@/db";
import { AppError } from "@/server/errors";
import { receivePostCall, signatureMatches } from "@/server/agent/post-call";

const MAX_BODY = 2_000_000;

export async function POST(request: Request) {
  const body = await request.text();
  if (body.length > MAX_BODY) return Response.json({ error: "The request is too large" }, { status: 413 });
  if (!signatureMatches(request.headers.get("elevenlabs-signature"), body)) {
    console.warn("Refused a post-call message without a good signature");
    return Response.json({ error: "Not allowed" }, { status: 401 });
  }
  try {
    return Response.json({ result: await receivePostCall(getDb(), body) });
  } catch (error) {
    if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
