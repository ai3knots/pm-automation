// Whether calls can go out right now, in plain words. The worker's own check is in voice/dialer.ts.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { CallLineDto } from "../lib/calls";

type Env = Record<string, string | undefined>;
type PhoneNumber = { phone_number_id: string; phone_number: string; label: string };

/** Where ElevenLabs reaches the CRM: an open test tunnel, else the server's own address. As in voice/connection.ts. */
async function publicAddress(env: Env) {
  const permanent = env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || null;
  try {
    const text = await readFile(join(/* turbopackIgnore: true */ process.cwd(), "voice", ".connection.json"), "utf8");
    return (JSON.parse(text) as { url: string }).url || permanent;
  } catch {
    return permanent;
  }
}

async function answers(url: string, secret: string) {
  try {
    const response = await fetch(`${url}/api/agent/tools/ping`, {
      method: "POST",
      headers: { "x-agent-secret": secret },
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function numberOf(id: string, key: string) {
  try {
    const response = await fetch("https://api.elevenlabs.io/v1/convai/phone-numbers", {
      headers: { "xi-api-key": key },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return ((await response.json()) as PhoneNumber[]).find((n) => n.phone_number_id === id)?.phone_number ?? null;
  } catch {
    return null;
  }
}

export async function getCallLine(env: Env = process.env): Promise<CallLineDto> {
  const { ELEVENLABS_API_KEY: key, VOICE_PHONE_NUMBER_ID: numberId, AGENT_PLATFORM_SECRET: secret = "" } = env;
  if (env.AGENTS_ENABLED !== "true") return { number: null, problems: ["The voice agents are switched off on the server."] };
  const [number, url] = await Promise.all([key && numberId ? numberOf(numberId, key) : null, publicAddress(env)]);
  const problems: string[] = [];
  if (!key || secret.length < 32) problems.push("ElevenLabs is not set up on the server.");
  if (!numberId) problems.push("No ElevenLabs number is chosen to call from.");
  if (!url || !(await answers(url, secret))) {
    problems.push("The connection between ElevenLabs and the CRM is closed, so the agents could not read or save anything.");
  }
  return { number, problems };
}
