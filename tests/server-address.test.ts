// On a server the CRM has its own address, with no test tunnel open. Nothing real is reached.
import { afterEach, expect, it, vi } from "vitest";

import { getCallLine } from "../src/server/call-line";
import type { Db } from "../src/db/client";
import { elevenLabsDialer } from "../voice/dialer";

// As if no tunnel were open, whatever is open on this machine.
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, existsSync: (path: string | URL) => !String(path).includes(".connection.json") && fs.existsSync(path) };
});
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return { ...fs, readFile: async () => Promise.reject(new Error("no tunnel")) };
});

const ENV = {
  AGENTS_ENABLED: "true",
  AGENT_PLATFORM_SECRET: "s".repeat(40),
  ELEVENLABS_API_KEY: "key",
  VOICE_PHONE_NUMBER_ID: "phnum_1",
};
const asked: string[] = [];
const answering = (ok: boolean) =>
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return url.includes("elevenlabs.io")
      ? Response.json([{ phone_number_id: "phnum_1", phone_number: "+12075550142", label: "x" }])
      : new Response(null, { status: ok ? 200 : 502 });
  });

afterEach(() => {
  vi.unstubAllGlobals();
  asked.length = 0;
});

it("places calls through the server's own address, and says so when it does not answer", async () => {
  const env = { ...ENV, PUBLIC_BASE_URL: "https://crm.example.com/" };
  const dialer = elevenLabsDialer(null as unknown as Db, env);
  answering(true);
  expect(await dialer.problem()).toBeNull();
  expect(await getCallLine(env)).toEqual({ number: "+12075550142", problems: [] });
  expect(asked.filter((u) => u === "https://crm.example.com/api/agent/tools/ping")).toHaveLength(2);

  answering(false);
  expect(await dialer.problem()).toContain("not reachable at https://crm.example.com");
  expect((await getCallLine(env)).problems).toHaveLength(1);
});

it("places none with no address at all", async () => {
  answering(true);
  expect(await elevenLabsDialer(null as unknown as Db, ENV).problem()).toContain("no public address");
  expect((await getCallLine(ENV)).problems).toHaveLength(1);
});
