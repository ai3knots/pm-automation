// The ERP tells us that something changed, so that it is read at once rather than
// on the worker's next round. The message is signed with a secret we chose when
// registering; anything else is turned away. What it says is not trusted beyond
// that: the change is still read from the ERP's log.
import { createHmac, timingSafeEqual } from "node:crypto";

import type { ErpHooks } from "./client";

export const WEBHOOK_PATH = "/api/erp/webhook";
const TOLERANCE_SECONDS = 300;

type Env = Record<string, string | undefined>;

/** The shared secret, or null where instant updates are not set up. */
export function webhookSecret(env: Env = process.env) {
  const secret = env.ERP_WEBHOOK_SECRET?.trim() ?? "";
  // The ERP takes nothing shorter.
  return secret.length >= 32 ? secret : null;
}

/** What to answer, and whether there is something to go and read. */
export function receiveErpWebhook(headers: Headers, body: string, env: Env = process.env, now = new Date()) {
  const secret = webhookSecret(env);
  if (!secret) return { status: 404, read: false };
  const time = headers.get("x-erp-timestamp") ?? "";
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(`${time}.${body}`).digest("hex")}`);
  const given = Buffer.from(headers.get("x-erp-signature") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { status: 401, read: false };
  if (!(Math.abs(now.getTime() / 1000 - Number(time)) <= TOLERANCE_SECONDS)) return { status: 401, read: false };
  let event: { type?: unknown; is_own?: unknown };
  try {
    event = JSON.parse(body);
  } catch {
    return { status: 400, read: false };
  }
  // Our own writes need no reading back, and a test has nothing to read.
  return { status: 200, read: event?.is_own !== true && event?.type !== "webhook.test" };
}

/** Points the ERP at this server, replacing what was there before, and has it send a test. */
export async function registerWebhook(erp: ErpHooks, publicUrl: string, secret: string) {
  const url = `${publicUrl.replace(/\/+$/, "")}${WEBHOOK_PATH}`;
  // The secret of an existing one cannot be changed, so it is made anew.
  for (const old of (await erp.webhooks()).filter((hook) => hook.url === url)) {
    const removed = await erp.write("DELETE", `/webhooks/${old.id}`);
    if (!removed.ok) throw new Error(`${removed.message} (${removed.code})`);
  }
  const made = await erp.write<{ id: number }>("POST", "/webhooks", { url, events: ["*"], secret });
  if (!made.ok) throw new Error(`${made.message} (${made.code}) ${JSON.stringify(made.details ?? {})}`);
  const test = await erp.write<{ delivered: boolean; status_code: number | null; error: string | null }>(
    "POST",
    `/webhooks/${made.data.id}/test`,
    {},
  );
  if (!test.ok) throw new Error(`${test.message} (${test.code})`);
  return { url, id: made.data.id, ...test.data };
}
