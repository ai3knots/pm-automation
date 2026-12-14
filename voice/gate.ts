// The only door a tunnel is pointed at. It passes on what ElevenLabs sends the CRM (tool
// calls, the start of an incoming call, and word that a call has ended) and nothing
// else, so no screen, sign-in page or staff route is reachable from outside. A
// permanent server's reverse proxy should let through these same paths and no others.
import { createServer } from "node:http";

/** Each door, and the most it accepts. */
export const DOORS: { path: RegExp; maxBody: number }[] = [
  { path: /^\/api\/agent\/tools\/[a-z_]{1,40}$/, maxBody: 30_000 },
  { path: /^\/api\/agent\/inbound$/, maxBody: 30_000 },
  // Carries a whole transcript.
  { path: /^\/api\/agent\/post-call$/, maxBody: 2_000_000 },
];

const PASSED = [
  "content-type",
  "x-agent-secret",
  "x-agent-session",
  "x-agent-conversation",
  "elevenlabs-signature",
];

export function createGate(crm: string, log: (line: string) => void = () => {}) {
  return createServer(async (request, response) => {
    const reply = (status: number, body: string) => {
      response.writeHead(status, { "content-type": "application/json" }).end(body);
    };
    const path = request.url ?? "";
    const door = DOORS.find((d) => d.path.test(path));
    if (request.method !== "POST" || !door) {
      return reply(404, '{"error":"Not found"}');
    }
    try {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of request) {
        size += part.length;
        if (size > door.maxBody) return reply(413, '{"error":"The request is too large"}');
        parts.push(part);
      }
      const headers = new Headers();
      for (const name of PASSED) {
        const value = request.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const upstream = await fetch(`${crm}${path}`, {
        method: "POST",
        headers,
        body: Buffer.concat(parts),
        redirect: "manual",
      });
      log(`${path.split("/").pop()}: ${upstream.status}`);
      reply(upstream.status, await upstream.text());
    } catch {
      log("The CRM did not answer. Is npm run dev running?");
      reply(502, '{"error":"The CRM is not running"}');
    }
  });
}
