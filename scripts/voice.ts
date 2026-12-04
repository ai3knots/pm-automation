// Sets up the ElevenLabs agents and runs test calls against the CRM on this machine.
//
//   npm run voice -- push [--force]     create or update the agents in ElevenLabs
//   npm run voice -- pull               bring prompts edited in ElevenLabs back here
//   npm run voice -- books              which books suit each kind of test call
//   npm run voice -- test <kind> --book "Title" [--url https://…] [--owner you@example.com]
//
// <kind> is welcome_call, brief_gathering or status_update. See voice/README.md.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { and, asc, eq, gt, isNull, max, or } from "drizzle-orm";

import { createDb, createPool, type Db } from "../src/db/client";
import { agentEvents } from "../src/db/schema";
import {
  AGENT_FLOWS,
  type AgentFlow,
  type AgentToolName,
  EVENT_LABELS,
  FLOW_CALLS,
} from "../src/lib/agent";
import type { StaffDto } from "../src/lib/domain";
import { isAdmin } from "../src/lib/roles";
import { buildAgentContext } from "../src/server/agent/context";
import { missingQuestions } from "../src/server/agent/questions";
import { changeSession, startSimulatedSession } from "../src/server/agent/sessions";
import { requireFlowOn } from "../src/server/agent/settings";
import { getHandoff } from "../src/server/handoff";
import { listProjects } from "../src/server/projects";
import { findStaffByEmail, listStaff } from "../src/server/staff";
import { PLACEHOLDERS, TOKEN_VARIABLE, VOICE_AGENTS } from "../voice/agents";
import {
  agentConfig,
  agentText,
  hash,
  localAgent,
  remoteAgent,
  remoteTool,
  writePrompts,
} from "../voice/config";
import {
  agentPage,
  eleven,
  type Made,
  NOT_CONNECTED,
  pointTools,
  readMade,
  saveMade,
  setVariables,
} from "../voice/elevenlabs";
import { createGate } from "../voice/gate";
import { toolConfig } from "../voice/tools";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const SECRET_NAME = "mph_crm_agent_platform_secret";
const GATE_PORT = Number(process.env.VOICE_GATE_PORT || 3600);
const crm = () => (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");

function platformSecret() {
  const secret = process.env.AGENT_PLATFORM_SECRET ?? "";
  if (secret.length < 32) throw new Error("Set AGENT_PLATFORM_SECRET in .env.local first.");
  return secret;
}

type Tool = { id: string; tool_config: Parameters<typeof remoteTool>[0] & { api_schema: object } };
type Agent = Parameters<typeof remoteAgent>[0] & {
  agent_id: string;
  platform_settings?: {
    auth?: { enable_auth?: boolean };
    workspace_overrides?: { webhooks?: unknown };
  };
};

const getTool = (id: string) => eleven<Tool>("GET", `/v1/convai/tools/${id}`);
const getAgent = (id: string) => eleven<Agent>("GET", `/v1/convai/agents/${id}`);
const usedTools = () => [...new Set(AGENT_FLOWS.flatMap((flow) => VOICE_AGENTS[flow].tools))];

async function pushSecret(made: Made) {
  const value = platformSecret();
  if (made.secretId) {
    await eleven("PATCH", `/v1/convai/secrets/${made.secretId}`, {
      type: "update",
      name: SECRET_NAME,
      value,
    });
  } else {
    const created = await eleven<{ secret_id: string }>("POST", "/v1/convai/secrets", {
      type: "new",
      name: SECRET_NAME,
      value,
    });
    made.secretId = created.secret_id;
    saveMade(made);
  }
  return made.secretId;
}

async function pushTool(made: Made, tool: AgentToolName, secretId: string, force: boolean) {
  const wanted = toolConfig(tool, { baseUrl: NOT_CONNECTED, secretId });
  const local = hash(remoteTool(wanted));
  const entry = made.tools[tool];
  if (!entry) {
    const { id } = await eleven<Tool>("POST", "/v1/convai/tools", { tool_config: wanted });
    const remote = hash(remoteTool((await getTool(id)).tool_config));
    made.tools[tool] = { id, local, remote };
    saveMade(made);
    return "created";
  }
  const found = await getTool(entry.id);
  const edited = hash(remoteTool(found.tool_config)) !== entry.remote;
  if (edited && !force) {
    return local === entry.local
      ? "kept as edited in ElevenLabs"
      : "NOT updated: edited in ElevenLabs and here. Use pull to compare, or push --force";
  }
  if (!edited && local === entry.local) return "unchanged";
  const { url } = found.tool_config.api_schema as { url: string };
  await eleven("PATCH", `/v1/convai/tools/${entry.id}`, {
    tool_config: { ...wanted, api_schema: { ...wanted.api_schema, url } },
  });
  made.tools[tool] = { id: entry.id, local, remote: hash(remoteTool((await getTool(entry.id)).tool_config)) };
  saveMade(made);
  return "updated";
}

const toolIdsFor = (made: Made, flow: AgentFlow) =>
  VOICE_AGENTS[flow].tools.map((tool) => made.tools[tool]!.id);

async function pushAgent(made: Made, flow: AgentFlow, force: boolean) {
  const managed = localAgent(flow, toolIdsFor(made, flow));
  const local = hash(managed);
  const entry = made.agents[flow];
  if (!entry) {
    const { agent_id: id } = await eleven<Agent>(
      "POST",
      "/v1/convai/agents/create",
      agentConfig(flow, managed),
    );
    made.agents[flow] = { id, local, remote: hash(remoteAgent(await getAgent(id))) };
    saveMade(made);
    return "created";
  }
  const edited = hash(remoteAgent(await getAgent(entry.id))) !== entry.remote;
  if (edited && !force) {
    return local === entry.local
      ? "kept as edited in ElevenLabs"
      : "NOT updated: edited in ElevenLabs and here. Run pull first, or push --force";
  }
  if (!edited && local === entry.local) return "unchanged";
  await eleven("PATCH", `/v1/convai/agents/${entry.id}`, { conversation_config: agentText(managed) });
  made.agents[flow] = { id: entry.id, local, remote: hash(remoteAgent(await getAgent(entry.id))) };
  saveMade(made);
  return "updated";
}

async function push(force: boolean) {
  const made = readMade();
  const secretId = await pushSecret(made);
  for (const tool of usedTools()) {
    console.log(`tool  ${tool}: ${await pushTool(made, tool, secretId, force)}`);
  }
  for (const flow of AGENT_FLOWS) {
    console.log(`agent ${VOICE_AGENTS[flow].name}: ${await pushAgent(made, flow, force)}`);
    const { id } = made.agents[flow]!;
    const { platform_settings: settings } = await getAgent(id);
    console.log(`      ${agentPage(id)}`);
    console.log(`      sign-in required: ${settings?.auth?.enable_auth === true}`);
    console.log(`      post-call webhook setting: ${JSON.stringify(settings?.workspace_overrides?.webhooks ?? null)}`);
  }
  // After the agents, which no longer name them.
  await dropRetiredTools(made);
}

/** Deletes tools of ours that no agent uses any more. Only ones this repository made. */
async function dropRetiredTools(made: Made) {
  const used: string[] = usedTools();
  for (const [tool, entry] of Object.entries(made.tools)) {
    if (used.includes(tool)) continue;
    const { tool_config } = await getTool(entry.id);
    if (!tool_config.name?.startsWith("mph_")) continue;
    await eleven("DELETE", `/v1/convai/tools/${entry.id}`);
    delete (made.tools as Record<string, unknown>)[tool];
    saveMade(made);
    console.log(`tool  ${tool}: removed`);
  }
}

async function pull() {
  const made = readMade();
  for (const flow of AGENT_FLOWS) {
    const entry = made.agents[flow];
    if (!entry) continue;
    const remote = remoteAgent(await getAgent(entry.id));
    if (hash(remote) === entry.remote) {
      console.log(`${flow}: not edited in ElevenLabs`);
      continue;
    }
    writePrompts(flow, remote.prompt, remote.firstMessage);
    const ours = toolIdsFor(made, flow);
    made.agents[flow] = { id: entry.id, local: hash(localAgent(flow, ours)), remote: hash(remote) };
    saveMade(made);
    console.log(`${flow}: prompt and opening line copied into voice/prompts/. Review with git diff.`);
    if (hash([...ours].sort()) !== hash(remote.toolIds)) {
      console.log("  Its list of tools differs from voice/agents.ts.");
    }
  }
  for (const [tool, entry] of Object.entries(made.tools)) {
    const remote = remoteTool((await getTool(entry.id)).tool_config);
    if (hash(remote) !== entry.remote) {
      console.log(`\nTool ${tool} was edited in ElevenLabs. Copy what you want into voice/tools.ts:`);
      console.log(JSON.stringify(remote, null, 2));
    }
  }
  console.log("\nThen run npm run test:db: it checks the rules every agent must keep.");
}

async function books(db: Db) {
  const lines: Record<AgentFlow, string[]> = {
    welcome_call: [],
    brief_gathering: [],
    status_update: [],
  };
  const handover: string[] = [];
  for (const project of await listProjects(db)) {
    if (project.state !== "active") continue;
    const { context } = await buildAgentContext(db, project.id);
    if (context.rules.handOverToHuman) {
      handover.push(project.bookTitle);
      continue;
    }
    if ((await getHandoff(db, project.id)).status === "confirmed" && project.stage === "onboarding") {
      lines.welcome_call.push(project.bookTitle);
    }
    const { remaining } = await missingQuestions(db, project.id);
    if (remaining > 0) lines.brief_gathering.push(`${project.bookTitle} (${remaining} questions)`);
    if (context.deliverables.length > 0) lines.status_update.push(project.bookTitle);
  }
  for (const flow of AGENT_FLOWS) {
    console.log(`${flow}:\n  ${lines[flow].join("\n  ") || "(no book is ideal; any active book will do)"}`);
  }
  console.log(`To test the hand-over to a person:\n  ${handover.join("\n  ") || "(none)"}`);
}

async function findAdmin(db: Db, email: string | undefined): Promise<StaffDto> {
  if (email) {
    const found = await findStaffByEmail(db, email);
    if (found && isAdmin(found.role) && found.isActive) return found;
    throw new Error(`${email} is not an active admin.`);
  }
  const admins = (await listStaff(db)).filter((s) => isAdmin(s.role) && s.isActive);
  if (admins.length !== 1) throw new Error("Say which admin you are: --owner you@example.com");
  return admins[0];
}

async function ping(base: string) {
  const response = await fetch(`${base}/api/agent/tools/ping`, {
    method: "POST",
    headers: { "x-agent-secret": platformSecret() },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { result: { agentsEnabled: boolean } }).result;
}

/** A temporary public address for the gate, which goes when this command does. */
function openTunnel(): Promise<{ url: string; process: ChildProcess }> {
  return new Promise((resolve, reject) => {
    const child = spawn("cloudflared", ["tunnel", "--url", `http://127.0.0.1:${GATE_PORT}`, "--no-autoupdate"]);
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("cloudflared did not give an address. Run it yourself and pass --url."));
    }, 45_000);
    const read = (chunk: Buffer) => {
      const url = chunk.toString().match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0];
      if (!url) return;
      clearTimeout(timer);
      resolve({ url, process: child });
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("cloudflared is not installed. Install it, or pass --url."));
    });
  });
}

async function reachable(url: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    // A new address takes a few seconds to exist.
    await new Promise((done) => setTimeout(done, 3000));
    if (await ping(url).catch(() => null)) return true;
  }
  return false;
}

async function test(db: Db, flow: AgentFlow, options: { book?: string; url?: string; owner?: string }) {
  const made = readMade();
  const agent = made.agents[flow];
  if (!agent) throw new Error("Create the agents first: npm run voice -- push");
  if (process.env.AGENTS_ENABLED !== "true") throw new Error("Set AGENTS_ENABLED=true in .env.local.");

  const wanted = options.book?.toLowerCase();
  const matches = (await listProjects(db)).filter(
    (p) => wanted && p.bookTitle.toLowerCase().includes(wanted),
  );
  if (matches.length !== 1) {
    throw new Error('Name one book with --book "Title". See: npm run voice -- books');
  }
  const book = matches[0];
  const admin = await findAdmin(db, options.owner);
  await requireFlowOn(db, flow).catch((error) => {
    throw new Error(`${error.message}. Turn on ${FLOW_CALLS[flow].toLowerCase()} on the Agent inbox screen.`);
  });

  const local = await ping(crm()).catch(() => undefined);
  if (local === undefined) throw new Error(`The CRM is not running at ${crm()}. Start npm run dev.`);
  if (!local?.agentsEnabled) {
    throw new Error("The running CRM has not read the agent settings. Restart npm run dev.");
  }

  const gate = createGate(crm(), (line) => console.log(`    gate ${line}`));
  await new Promise<void>((done, fail) => gate.once("error", fail).listen(GATE_PORT, "127.0.0.1", done));
  let tunnel: ChildProcess | undefined;
  let sessionId: string | undefined;
  let watching: NodeJS.Timeout | undefined;

  async function endSession() {
    if (sessionId) await changeSession(db, admin, sessionId, { action: "stop" }).catch(() => {});
    sessionId = undefined;
  }

  try {
    let url = options.url?.replace(/\/+$/, "");
    if (!url) {
      console.log("Opening a temporary tunnel to the gate (only agent tool calls pass it)…");
      const opened = await openTunnel();
      url = opened.url;
      tunnel = opened.process;
    }
    console.log(`Public address: ${url}`);
    if (!(await reachable(url))) {
      console.log("Could not reach that address from here yet. Carrying on; ElevenLabs may still reach it.");
    }
    await pointTools(made, url);

    let seen = 0;
    async function fresh() {
      await endSession();
      const session = await startSimulatedSession(db, admin, { projectId: book.id, flow });
      sessionId = session.sessionId;
      await setVariables(agent!.id, {
        ...PLACEHOLDERS,
        client_name: book.clientName.split(" ")[0],
        book_title: book.bookTitle,
        [TOKEN_VARIABLE]: session.token,
      });
      console.log(`\nReady: ${VOICE_AGENTS[flow].name}, about "${book.bookTitle}". Good for 30 minutes.`);
      console.log(`Open ${agentPage(agent!.id)} (reload if already open) and start a test call.`);
      console.log("Press Enter for a fresh call, or type q and Enter to finish.\n");
    }

    const [latest] = await db.select({ sequence: max(agentEvents.sequence) }).from(agentEvents);
    seen = latest.sequence ?? 0;
    await fresh();

    // What the CRM was asked, as it happens.
    watching = setInterval(async () => {
      const rows = await db
        .select()
        .from(agentEvents)
        .where(
          and(
            gt(agentEvents.sequence, seen),
            or(eq(agentEvents.sessionId, sessionId ?? ""), isNull(agentEvents.sessionId)),
          ),
        )
        .orderBy(asc(agentEvents.sequence))
        .catch(() => []);
      for (const row of rows) {
        seen = Math.max(seen, row.sequence);
        const outcome = row.outcome === "allowed" ? "ok" : `REFUSED: ${row.detail}`;
        console.log(`  ${EVENT_LABELS[row.tool] ?? row.tool}: ${outcome}`);
      }
    }, 2000);

    const input = createInterface({ input: process.stdin });
    for await (const line of input) {
      if (line.trim().toLowerCase() === "q") break;
      await fresh();
    }
    input.close();
  } finally {
    clearInterval(watching);
    await endSession();
    await setVariables(agent.id, PLACEHOLDERS).catch(() => {});
    await pointTools(made, NOT_CONNECTED).catch(() => {});
    tunnel?.kill();
    gate.close();
    console.log("Finished. The tunnel is closed.");
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      force: { type: "boolean" },
      book: { type: "string" },
      url: { type: "string" },
      owner: { type: "string" },
    },
  });
  const [command, kind] = positionals;
  if (command === "push") return push(values.force ?? false);
  if (command === "pull") return pull();
  if (command !== "books" && command !== "test") {
    throw new Error("Use: npm run voice -- push | pull | books | test <kind> --book \"Title\"");
  }
  if (command === "test" && !AGENT_FLOWS.includes(kind as AgentFlow)) {
    throw new Error(`Say which kind of call: ${AGENT_FLOWS.join(", ")}`);
  }
  const pool = createPool();
  try {
    const db = createDb(pool);
    await (command === "books" ? books(db) : test(db, kind as AgentFlow, values));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
