// The only door a tunnel is pointed at. It passes agent tool calls to the CRM and
// nothing else, so no screen, sign-in page or staff route is reachable from outside.
import { createServer } from "node:http";

const TOOL_PATH = /^\/api\/agent\/tools\/[a-z_]{1,40}$/;
const PASSED = ["content-type", "x-agent-secret", "x-agent-session", "x-agent-conversation"];
const MAX_BODY = 30_000;

export function createGate(crm: string, log: (line: string) => void = () => {}) {
  return createServer(async (request, response) => {
    const reply = (status: number, body: string) => {
      response.writeHead(status, { "content-type": "application/json" }).end(body);
    };
    const path = request.url ?? "";
    if (request.method !== "POST" || !TOOL_PATH.test(path)) {
      return reply(404, '{"error":"Not found"}');
    }
    try {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of request) {
        size += part.length;
        if (size > MAX_BODY) return reply(413, '{"error":"The request is too large"}');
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
