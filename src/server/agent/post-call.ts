// ElevenLabs tells the CRM when a call has finished, with its transcript and how it was
// judged, so the record is complete at once instead of on the worker's next look. The
// message is signed with a secret we share; anything unsigned is turned away. The raw
// message is never kept: it carries the call's secret variables, including the session
// token, unredacted.
import { createHmac, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { agentSessions } from "../../db/schema";
import { AppError } from "../errors";
import { recordAnalysis } from "./report";

/** How old a signed message may be. */
const TOLERANCE_SECONDS = 30 * 60;

type Env = Record<string, string | undefined>;

/** Checks the `ElevenLabs-Signature` header: `t=<unix seconds>,v0=<hex HMAC-SHA256 of "t.body">`. */
export function signatureMatches(header: string | null, body: string, env: Env = process.env, now = new Date()) {
  const secret = env.ELEVENLABS_WEBHOOK_SECRET ?? "";
  if (secret.length < 16 || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const stamp = Number(parts.t);
  if (!Number.isFinite(stamp) || Math.abs(now.getTime() / 1000 - stamp) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${parts.t}.${body}`).digest();
  const given = Buffer.from(parts.v0 ?? "", "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type PostCall = {
  type?: string;
  data?: {
    conversation_id?: string;
    status?: string;
    transcript?: { role?: string; message?: string | null }[];
    analysis?: {
      evaluation_criteria_results?: Record<
        string,
        { criteria_id: string; result: "success" | "failure" | "unknown"; rationale: string }
      >;
    } | null;
  };
};

/** Takes in one finished call. Returns what was done, for the log. */
export async function receivePostCall(db: Db, body: string, now = new Date()) {
  let message: PostCall;
  try {
    message = JSON.parse(body) as PostCall;
  } catch {
    throw new AppError(400, "Not JSON");
  }
  if (message.type !== "post_call_transcription") return { taken: false, why: "not a transcript" };
  const conversation = message.data?.conversation_id;
  if (!conversation || !/^[A-Za-z0-9_-]{4,100}$/.test(conversation)) return { taken: false, why: "no conversation" };
  const [session] = await db
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(eq(agentSessions.platformConversationId, conversation));
  // A call of some other agent in the workspace: not ours to keep.
  if (!session) return { taken: false, why: "not one of ours" };
  const transcript = (message.data?.transcript ?? []).flatMap((turn) =>
    turn.message
      ? [{ speaker: turn.role === "agent" ? ("agent" as const) : ("caller" as const), text: turn.message }]
      : [],
  );
  const judgements = Object.values(message.data?.analysis?.evaluation_criteria_results ?? {}).map((r) => ({
    id: r.criteria_id,
    result: r.result,
    rationale: r.rationale,
  }));
  await recordAnalysis(db, session.id, { transcript, judgements }, now);
  return { taken: true };
}
