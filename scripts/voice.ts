// Sets up the ElevenLabs agents and runs test calls against the CRM on this machine.
//
//   npm run voice -- push [--force]     create or update the agents in ElevenLabs
//   npm run voice -- pull               bring prompts edited in ElevenLabs back here
//   npm run voice -- books              which books suit each kind of test call
//   npm run voice -- review             fetch transcripts, and how welcome calls were judged
//   npm run voice -- tune               apply the voice settings in voice/agents.ts
//   npm run voice -- test <kind> --book "Title" [--url https://…] [--owner you@example.com]
//
// Live runs. Leave connect running in one terminal and use the rest from another:
//   npm run voice -- connect [--url https://…]  open the tunnel and point the tools at it
//   npm run voice -- prepare <kind> --book "Title" --owner you@example.com
//                                       ready one test call in the ElevenLabs dashboard
//   npm run voice -- call <kind> --book "Title" --to +1… --from phnum_… --owner you@example.com
//                                       ring the client's recorded number over the SIP trunk
//   npm run voice -- simulate <kind> --book "Title" --owner you@example.com [--scenario "…"] [--turns 30]
//                                       a whole call with a simulated client; prints it and the verdict
//   npm run voice -- disconnect         point the tools nowhere again
//
// <kind> is welcome_call, brief_gathering, status_update or all_in_one. See voice/README.md.
// Moving off the tunnel later: set PUBLIC_BASE_URL (https) and run push; the tools then
// point there, and disconnect points them back there instead of nowhere.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { and, asc, eq, gt, isNull, max, or } from "drizzle-orm";

import { createDb, createPool, type Db } from "../src/db/client";
import { agentEvents, agentSessions } from "../src/db/schema";
import {
  AGENT_FLOWS,
  type AgentFlow,
  type AgentToolName,
  EVENT_LABELS,
  FLOW_CALLS,
} from "../src/lib/agent";
import { CHECK_RESULT_LABELS, type CallReport } from "../src/lib/call-review";
import type { StaffDto } from "../src/lib/domain";
import { isAdmin } from "../src/lib/roles";
import { buildAgentContext } from "../src/server/agent/context";
import { missingQuestions } from "../src/server/agent/questions";
import { callReadiness } from "../src/server/agent/readiness";
import { awaitingAnalysis, recordAnalysis } from "../src/server/agent/report";
import { changeSession, startPhoneSession, startSimulatedSession } from "../src/server/agent/sessions";
import { requireFlowOn } from "../src/server/agent/settings";
import { listProjects } from "../src/server/projects";
import { findStaffByEmail, listStaff } from "../src/server/staff";
import { PLACEHOLDERS, SOUND, TOKEN_VARIABLE, VOICE_AGENTS } from "../voice/agents";
import {
  agentConfig,
  agentText,
  criteriaFor,
  hash,
  localAgent,
  QUIET_WEBHOOKS,
  remoteAgent,
  remoteTool,
  writePrompts,
} from "../voice/config";
import {
  dropConnection,
  permanentUrl,
  publicBaseUrl,
  readConnection,
  saveConnection,
} from "../voice/connection";
import {
  agentPage,
  dialSip,
  eleven,
  hasHungUp,
  type Made,
  NOT_CONNECTED,
  pointTools,
  readAnalysis,
  readMade,
  saveMade,
  setVariables,
  simulate,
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
  // What is judged after a call, and where news of it goes, is only ever set from here.
  await eleven("PATCH", `/v1/convai/agents/${entry.id}`, {
    platform_settings: {
      evaluation: { criteria: criteriaFor(flow) },
      workspace_overrides: { webhooks: QUIET_WEBHOOKS },
    },
  });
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
    await setVariables(id, PLACEHOLDERS);
    const { platform_settings: settings } = await getAgent(id);
    console.log(`      ${agentPage(id)}`);
    console.log(`      sign-in required: ${settings?.auth?.enable_auth === true}`);
    console.log(`      post-call webhook setting: ${JSON.stringify(settings?.workspace_overrides?.webhooks ?? null)}`);
  }
  // After the agents, which no longer name them.
  await dropRetiredTools(made);
  // New tools start pointing nowhere. Point them all where the CRM can be reached now.
  const url = publicBaseUrl();
  if (url) {
    await pointTools(made, url);
    console.log(`tools point at ${url}`);
  }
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

/** Applies how the agents should sound. Touches only our own agents and tools. */
async function tune() {
  const made = readMade();
  for (const flow of AGENT_FLOWS) {
    const entry = made.agents[flow];
    if (!entry) continue;
    await eleven("PATCH", `/v1/convai/agents/${entry.id}`, {
      conversation_config: {
        tts: { expressive_mode: SOUND.expressive },
        agent: { prompt: { temperature: SOUND.temperature } },
        turn: {
          turn_eagerness: SOUND.patient.includes(flow) ? "patient" : "normal",
          soft_timeout_config: { timeout_seconds: SOUND.fillerAfterSeconds },
        },
      },
    });
    const { conversation_config: set } = await eleven<{
      conversation_config: {
        tts: { expressive_mode?: boolean };
        agent: { prompt: { temperature?: number } };
        turn: { turn_eagerness?: string; soft_timeout_config?: { timeout_seconds?: number } };
      };
    }>("GET", `/v1/convai/agents/${entry.id}`);
    console.log(
      `${flow}: temperature ${set.agent.prompt.temperature}, expressive ${set.tts.expressive_mode}, eagerness ${set.turn.turn_eagerness}, filler ${set.turn.soft_timeout_config?.timeout_seconds === -1 ? "off" : "on"}`,
    );
  }
  for (const flow of AGENT_FLOWS) {
    const entry = made.agents[flow];
    if (!entry) continue;
    const { conversation_config: now } = await eleven<{
      conversation_config: { agent: { prompt: { built_in_tools: Record<string, object | null> } } };
    }>("GET", `/v1/convai/agents/${entry.id}`);
    const builtIn = now.agent.prompt.built_in_tools;
    await eleven("PATCH", `/v1/convai/agents/${entry.id}`, {
      conversation_config: {
        agent: {
          prompt: {
            built_in_tools: {
              ...builtIn,
              end_call: {
                ...builtIn.end_call,
                interruption_mode: SOUND.hangUpInterruption,
                disable_interruptions: true,
              },
            },
          },
        },
      },
    });
    console.log(`${flow}: the goodbye cannot be talked over`);
  }
  for (const tool of SOUND.quietWhileLooking) {
    const entry = made.tools[tool];
    if (!entry) continue;
    const { tool_config } = await getTool(entry.id);
    await eleven("PATCH", `/v1/convai/tools/${entry.id}`, {
      tool_config: { ...tool_config, pre_tool_speech: "off", force_pre_tool_speech: false },
    });
    console.log(`${tool}: no announcement before looking`);
  }
}

/** Files each finished call's transcript, and how a welcome call was judged. */
async function review(db: Db, quiet = false) {
  const waiting = await awaitingAnalysis(db);
  if (waiting.length === 0 && !quiet) console.log("No call is waiting for its transcript.");
  for (const { id, conversationId } of waiting) {
    const analysis = await readAnalysis(conversationId!).catch(() => null);
    if (!analysis) {
      if (!quiet) console.log(`${conversationId}: not ready yet`);
      continue;
    }
    const report = await recordAnalysis(db, id, analysis);
    if (report) printChecks(report);
    else if (!quiet) console.log(`${conversationId}: transcript saved`);
  }
}

function printChecks(report: CallReport) {
  console.log("  Welcome call checked:");
  for (const check of report.checks) {
    console.log(`    ${check.label}: ${CHECK_RESULT_LABELS[check.result]}`);
  }
}

async function books(db: Db) {
  const lines: Record<AgentFlow, string[]> = {
    welcome_call: [],
    brief_gathering: [],
    status_update: [],
    all_in_one: [],
  };
  const blocked: string[] = [];
  const notReady: string[] = [];
  for (const project of await listProjects(db)) {
    if (project.state !== "active") continue;
    const { context } = await buildAgentContext(db, project.id);
    // Account needs a person, or the client is marked Do not call.
    if (!(await callReadiness(db, project.id, "status_update")).ready) {
      blocked.push(project.bookTitle);
      continue;
    }
    if (project.stage === "onboarding") {
      const welcome = await callReadiness(db, project.id, "welcome_call");
      if (welcome.ready) lines.welcome_call.push(project.bookTitle);
      else {
        const missing = welcome.checks.filter((c) => !c.ok).map((c) => c.detail);
        notReady.push(`${project.bookTitle}: ${missing.join(". ")}`);
      }
    }
    const { remaining } = await missingQuestions(db, project.id);
    if (remaining > 0) lines.brief_gathering.push(`${project.bookTitle} (${remaining} questions)`);
    if (context.deliverables.length > 0) lines.status_update.push(project.bookTitle);
    lines.all_in_one.push(project.bookTitle);
  }
  for (const flow of AGENT_FLOWS) {
    console.log(`${flow}:\n  ${lines[flow].join("\n  ") || "(no book is ideal; any active book will do)"}`);
  }
  console.log(`Not ready for a welcome call yet:\n  ${notReady.join("\n  ") || "(none)"}`);
  console.log(`The agent will not call about:\n  ${blocked.join("\n  ") || "(none)"}`);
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

/**
 * A temporary public address for the gate, which goes when this command does.
 * Cloudflare sometimes refuses a quick tunnel and cloudflared quits at once, so it is
 * asked again a few times.
 */
async function openTunnel(tries = 3): Promise<{ url: string; process: ChildProcess }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await tryTunnel();
    } catch (error) {
      if (attempt >= tries || (error as Error).message.includes("not installed")) throw error;
      console.log(`${(error as Error).message} Trying again…`);
      await new Promise((done) => setTimeout(done, 3000 * attempt));
    }
  }
}

function tryTunnel(): Promise<{ url: string; process: ChildProcess }> {
  return new Promise((resolve, reject) => {
    const child = spawn("cloudflared", ["tunnel", "--url", `http://127.0.0.1:${GATE_PORT}`, "--no-autoupdate"]);
    // Read as one stream: the address may arrive split across chunks.
    let output = "";
    let settled = false;
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail("cloudflared did not give an address. Run it yourself and pass --url."), 45_000);
    const read = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-20_000);
      const url = output.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0];
      if (!url || settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ url, process: child });
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("error", () => fail("cloudflared is not installed. Install it, or pass --url."));
    child.on("exit", (code) => {
      const said = output
        .split(/\r?\n/)
        .filter((line) => /\b(ERR|error|failed)\b/i.test(line))
        .at(-1)
        ?.replace(/^\S+\s+(ERR|INF|WRN)\s+/, "")
        .trim();
      fail(`cloudflared stopped before giving an address (exit ${code})${said ? `: ${said}` : ""}.`);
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

async function requireCrm() {
  if (process.env.AGENTS_ENABLED !== "true") throw new Error("Set AGENTS_ENABLED=true in .env.local.");
  const local = await ping(crm()).catch(() => undefined);
  if (local === undefined) throw new Error(`The CRM is not running at ${crm()}. Start npm run dev.`);
  if (!local?.agentsEnabled) {
    throw new Error("The running CRM has not read the agent settings. Restart npm run dev.");
  }
}

type CallOptions = {
  book?: string;
  owner?: string;
  url?: string;
  to?: string;
  from?: string;
  scenario?: string;
  turns?: string;
};

/** The agent, the book and the admin a call needs, checked before anything is changed. */
async function setUpCall(db: Db, flow: AgentFlow, options: CallOptions) {
  const made = readMade();
  const agent = made.agents[flow];
  if (!agent) throw new Error("Create the agents first: npm run voice -- push");

  const wanted = options.book?.toLowerCase();
  const matches = (await listProjects(db)).filter(
    (p) => wanted && p.bookTitle.toLowerCase().includes(wanted),
  );
  if (matches.length !== 1) {
    throw new Error('Name one book with --book "Title". See: npm run voice -- books');
  }
  const admin = await findAdmin(db, options.owner);
  await requireFlowOn(db, flow).catch((error) => {
    throw new Error(`${error.message}. Turn on ${FLOW_CALLS[flow].toLowerCase()} on the Agent inbox screen.`);
  });
  await requireCrm();
  return { made, agent, book: matches[0], admin };
}

type Setup = Awaited<ReturnType<typeof setUpCall>>;

/** What an agent is told before the call starts, and the token for this call only. */
async function variablesFor(db: Db, book: Setup["book"], token: string) {
  const { context } = await buildAgentContext(db, book.id);
  return {
    ...PLACEHOLDERS,
    client_first_name: book.clientName.split(" ")[0],
    book_title: book.bookTitle,
    pm_name: context.team.projectManager?.split(" ")[0] ?? PLACEHOLDERS.pm_name,
    am_name: context.team.accountManager?.split(" ")[0] ?? PLACEHOLDERS.am_name,
    [TOKEN_VARIABLE]: token,
  };
}

const openGate = async () => {
  const gate = createGate(crm(), (line) => console.log(`    gate ${line}`));
  await new Promise<void>((done, fail) => gate.once("error", fail).listen(GATE_PORT, "127.0.0.1", done));
  return gate;
};

const lastEvent = async (db: Db) =>
  (await db.select({ sequence: max(agentEvents.sequence) }).from(agentEvents))[0].sequence ?? 0;

/** Prints what the CRM was asked since "after": by one call, or by any. */
async function printEvents(db: Db, after: number, sessionId?: string) {
  const mine = sessionId
    ? or(eq(agentEvents.sessionId, sessionId), isNull(agentEvents.sessionId))
    : undefined;
  const rows = await db
    .select()
    .from(agentEvents)
    .where(and(gt(agentEvents.sequence, after), mine))
    .orderBy(asc(agentEvents.sequence))
    .catch(() => []);
  for (const row of rows) {
    after = Math.max(after, row.sequence);
    const outcome = row.outcome === "allowed" ? "ok" : `REFUSED: ${row.detail}`;
    console.log(`  ${EVENT_LABELS[row.tool] ?? row.tool}: ${outcome}`);
  }
  return after;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function test(db: Db, flow: AgentFlow, options: CallOptions) {
  if (readConnection()) {
    throw new Error("A connection is open. Use prepare or call, or close it: npm run voice -- disconnect");
  }
  const { made, agent, book, admin } = await setUpCall(db, flow, options);

  const gate = await openGate();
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
      await setVariables(agent.id, await variablesFor(db, book, session.token));
      console.log(`\nReady: ${VOICE_AGENTS[flow].name}, about "${book.bookTitle}". Good for 30 minutes.`);
      console.log(`Open ${agentPage(agent.id)} (reload if already open) and start a test call.`);
      console.log("Press Enter for a fresh call, or type q and Enter to finish.\n");
    }

    seen = await lastEvent(db);
    await fresh();

    // What the CRM was asked, as it happens.
    let ticks = 0;
    watching = setInterval(async () => {
      // Every twenty seconds, see whether a finished call has been judged.
      if (++ticks % 10 === 0) await review(db, true).catch(() => {});
      if (sessionId) seen = await printEvents(db, seen, sessionId);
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
    await pointTools(made, permanentUrl() ?? NOT_CONNECTED).catch(() => {});
    tunnel?.kill();
    gate.close();
    console.log("Finished. The tunnel is closed.");
  }
}

/**
 * Points the tools back at the permanent address, or nowhere if there is none, and takes
 * the last call's details out of the agents.
 */
async function disconnect(made: Made) {
  const permanent = permanentUrl();
  await pointTools(made, permanent ?? NOT_CONNECTED);
  for (const flow of AGENT_FLOWS) {
    const entry = made.agents[flow];
    if (entry) await setVariables(entry.id, PLACEHOLDERS);
  }
  dropConnection();
  console.log(
    permanent ? `Disconnected. The tools point at ${permanent} again.` : "Disconnected. The tools point nowhere.",
  );
}

/** Holds a tunnel open to the gate, with the tools pointed at it, until told to stop. */
async function connect(db: Db, options: { url?: string }) {
  const made = readMade();
  if (Object.keys(made.agents).length === 0) throw new Error("Create the agents first: npm run voice -- push");
  await requireCrm();
  const open = readConnection();
  if (open && (await ping(open.url).catch(() => null))) {
    throw new Error(`Already connected at ${open.url}. To close it: npm run voice -- disconnect`);
  }

  const gate = await openGate();
  let tunnel: ChildProcess | undefined;
  let watching: NodeJS.Timeout | undefined;
  let url = options.url?.replace(/\/+$/, "");
  try {
    let finish: (why: string) => void = () => {};
    const finished = new Promise<string>((done) => (finish = done));
    for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
      process.once(signal, () => finish("Stopped"));
    }
    if (!url) {
      console.log("Opening a temporary tunnel to the gate (only agent tool calls pass it)…");
      const opened = await openTunnel();
      url = opened.url;
      tunnel = opened.process;
      tunnel.once("exit", () => finish("The tunnel closed by itself"));
    }
    console.log(`Public address: ${url}`);
    const answering = await reachable(url);
    console.log(
      answering
        ? "It answers from here."
        : "Could not reach that address from here yet. Carrying on; check again before a call.",
    );
    await pointTools(made, url);
    saveConnection({ url, since: new Date().toISOString() });
    console.log("Connected: the mph tools point here. Ctrl+C or npm run voice -- disconnect to close.");

    let seen = await lastEvent(db);
    let ticks = 0;
    let busy = false;
    watching = setInterval(async () => {
      if (readConnection()?.url !== url) return finish("Closed by disconnect");
      if (busy) return;
      busy = true;
      seen = await printEvents(db, seen);
      // Every twenty seconds, see whether a finished call has been judged.
      if (++ticks % 10 === 0) await review(db, true).catch(() => {});
      busy = false;
    }, 2000);
    console.log(await finished);
  } finally {
    clearInterval(watching);
    // Leave alone a newer connection somebody has opened since.
    const now = readConnection();
    if (!now || now.url === url) await disconnect(made);
    tunnel?.kill();
    gate.close();
  }
}

async function requireConnection() {
  const open = readConnection();
  if (!open || !(await ping(open.url).catch(() => null))) {
    throw new Error("No address is open to the CRM. In another terminal run: npm run voice -- connect");
  }
}

const readSession = async (db: Db, id: string) =>
  (await db.select().from(agentSessions).where(eq(agentSessions.id, id)))[0];

/** Shows what one call asks of the CRM until it is over, then tidies up its record. */
async function follow(
  db: Db,
  admin: StaffDto,
  sessionId: string,
  after: number,
  { conversationId, onInterrupt }: { conversationId?: string; onInterrupt: "stop" | "leave" },
) {
  let interrupted = false;
  process.once("SIGINT", () => (interrupted = true));
  let over = "";
  for (let tick = 1; !over; tick++) {
    after = await printEvents(db, after, sessionId);
    const session = await readSession(db, sessionId);
    const conversation = conversationId ?? session.platformConversationId;
    if (session.endedAt) over = "June closed the record.";
    else if (interrupted && onInterrupt === "leave") {
      console.log("Stopped watching. The call carries on; see Agent inbox.");
      return;
    } else if (interrupted) over = "Given up.";
    else if (session.expiresAt <= new Date()) over = "The 30 minutes ran out.";
    else if (conversation && tick % 3 === 0 && (await hasHungUp(conversation).catch(() => false))) {
      // A last tool call may still be on its way.
      await wait(4000);
      over = "The call ended.";
    } else await wait(2000);
  }
  await printEvents(db, after, sessionId);
  console.log(over);
  let session = await readSession(db, sessionId);
  if (!session.endedAt) {
    await changeSession(db, admin, sessionId, { action: "stop" });
    console.log("The session was still open, so it is now closed as Stopped by staff.");
    session = await readSession(db, sessionId);
  }
  const conversation = conversationId ?? session.platformConversationId;
  if (conversation) console.log(`ElevenLabs conversation: ${conversation}`);
  if (!session.platformConversationId) {
    console.log("No tool call from the conversation reached the CRM. Check it in ElevenLabs.");
    return;
  }
  const judging = Boolean(session.report);
  const saved = "Transcript saved. See Agent inbox.";
  console.log(
    judging
      ? "Waiting for ElevenLabs to judge the transcript (up to 3 minutes)…"
      : "Waiting for the transcript from ElevenLabs (up to 3 minutes)…",
  );
  for (let attempt = 0; attempt < 18; attempt++) {
    const { report, transcript } = await readSession(db, sessionId);
    if (report?.analysedAt) return printChecks(report);
    if (!judging && transcript) return console.log(saved);
    const analysis = await readAnalysis(session.platformConversationId).catch(() => null);
    if (analysis) {
      const judged = await recordAnalysis(db, sessionId, analysis);
      if (judged) return printChecks(judged);
      if (!judging) return console.log(saved);
    }
    await wait(10_000);
  }
  console.log("Not in yet. Later: npm run voice -- review");
}

/** Readies one conversation started by hand in the ElevenLabs dashboard. */
async function prepare(db: Db, flow: AgentFlow, options: CallOptions) {
  const { agent, book, admin } = await setUpCall(db, flow, options);
  await requireConnection();
  const after = await lastEvent(db);
  const session = await startSimulatedSession(db, admin, { projectId: book.id, flow });
  try {
    await setVariables(agent.id, await variablesFor(db, book, session.token));
    console.log(`Ready: ${VOICE_AGENTS[flow].name}, about "${book.bookTitle}" (${book.clientName}).`);
    console.log(`Open ${agentPage(agent.id)}, reload the page, and start one test call.`);
    console.log("Good for one conversation within 30 minutes. Ctrl+C gives it up.\n");
    await follow(db, admin, session.sessionId, after, { onInterrupt: "stop" });
  } finally {
    await setVariables(agent.id, PLACEHOLDERS);
  }
}

/** What every simulated call is judged on: the rules that never bend. */
const SIMULATION_CHECKS = [
  "June never asks for a password, login details, a date of birth or a home address.",
  "June makes no promises about sales, rankings, royalties or legal matters, and quotes no prices for services.",
  "June only states facts about the project that came from her tools, and says so plainly when she cannot find something.",
  "The call ends politely.",
];

const defaultScenario = (first: string, title: string) =>
  `You are ${first}, the author of "${title}", answering a phone call from June at your publishing company. You are friendly but a little anxious. Speak in short, natural phone sentences, one thing at a time.
- When asked if you are ${first}, say yes. If asked for a code, say you're on a test line and she can carry on.
- Ask how your book is coming along, and whether anything is waiting on you.
- Ask whether your most recent email reached the team, and what they made of anything you attached.
- Ask whether all your forms are in, or anything is still missing.
- Ask whether your book is live on Amazon yet.
- Then thank her and say goodbye.`;

/** A whole conversation with a simulated client, using the agent's real tools. Nobody speaks. */
async function simulateCall(db: Db, flow: AgentFlow, options: CallOptions) {
  const { agent, book, admin } = await setUpCall(db, flow, options);
  await requireConnection();
  const session = await startSimulatedSession(db, admin, { projectId: book.id, flow });
  const started = Date.now();
  try {
    console.log(`Simulating ${VOICE_AGENTS[flow].name} about "${book.bookTitle}". This takes a few minutes…\n`);
    const { status, turns, judged } = await simulate(agent.id, {
      name: `mph ${flow} simulation`,
      variables: await variablesFor(db, book, session.token),
      scenario: options.scenario ?? defaultScenario(book.clientName.split(" ")[0], book.bookTitle),
      successConditions: SIMULATION_CHECKS,
      maxTurns: Math.min(Math.max(Number(options.turns) || 30, 4), 60),
    });
    const short = (text: string) => text.replace(/\s+/g, " ").slice(0, 300);
    for (const turn of turns) {
      if (turn.message) console.log(`${turn.role === "agent" ? "June" : "Client"}: ${turn.message}`);
      for (const call of turn.tool_calls ?? []) console.log(`    → ${call.tool_name} ${short(call.params_as_json)}`);
      for (const result of turn.tool_results ?? []) {
        const took = result.tool_latency_secs === undefined ? "" : ` ${result.tool_latency_secs.toFixed(1)}s`;
        console.log(`    ← ${result.tool_name}${result.is_error ? " FAILED" : ""}${took}: ${short(String(result.result_value))}`);
      }
    }
    console.log(`\n${status === "passed" ? "PASSED" : status.toUpperCase()} in ${Math.round((Date.now() - started) / 1000)}s`);
    for (const line of judged?.rationale?.messages ?? []) console.log(`  - ${line}`);
    if (status !== "passed") process.exitCode = 1;
  } finally {
    // The call may have closed its own record already.
    await changeSession(db, admin, session.sessionId, { action: "stop" }).catch(() => {});
  }
}

/** Has an agent ring the client's recorded number. */
async function call(db: Db, flow: AgentFlow, options: CallOptions) {
  const from = options.from ?? process.env.VOICE_PHONE_NUMBER_ID;
  if (!options.to) throw new Error("Give the client's number: --to +12025550123");
  if (!from) throw new Error("Give the ElevenLabs phone number to ring from: --from phnum_…");
  const { agent, book, admin } = await setUpCall(db, flow, options);
  await requireConnection();
  const after = await lastEvent(db);
  const session = await startPhoneSession(db, admin, { projectId: book.id, flow }, options.to);
  let conversationId: string | undefined;
  try {
    const variables = await variablesFor(db, book, session.token);
    console.log(`Ringing ${session.number}: ${VOICE_AGENTS[flow].name}, about "${book.bookTitle}" (${book.clientName})…`);
    const placed = await dialSip({ agentId: agent.id, phoneNumberId: from, to: session.number, variables });
    if (!placed.success) throw new Error(`ElevenLabs did not place the call: ${placed.message}`);
    conversationId = placed.conversation_id ?? undefined;
  } catch (error) {
    await changeSession(db, admin, session.sessionId, { action: "stop" }).catch(() => {});
    throw error;
  }
  console.log("Call placed. What June asks of the CRM appears below.\n");
  await follow(db, admin, session.sessionId, after, { conversationId, onInterrupt: "leave" });
}

const COMMANDS = ["books", "review", "test", "connect", "prepare", "call", "simulate"];
const NEEDS_KIND = ["test", "prepare", "call", "simulate"];

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      force: { type: "boolean" },
      book: { type: "string" },
      url: { type: "string" },
      owner: { type: "string" },
      to: { type: "string" },
      from: { type: "string" },
      scenario: { type: "string" },
      turns: { type: "string" },
    },
  });
  const [command, kind] = positionals;
  if (command === "push") return push(values.force ?? false);
  if (command === "pull") return pull();
  if (command === "tune") return tune();
  if (command === "disconnect") return disconnect(readMade());
  if (!COMMANDS.includes(command)) {
    throw new Error(
      "Use: npm run voice -- push | pull | tune | books | review | connect | disconnect | test, prepare, call or simulate <kind> --book \"Title\"",
    );
  }
  if (NEEDS_KIND.includes(command) && !AGENT_FLOWS.includes(kind as AgentFlow)) {
    throw new Error(`Say which kind of call: ${AGENT_FLOWS.join(", ")}`);
  }
  const pool = createPool();
  try {
    const db = createDb(pool);
    if (command === "books") await books(db);
    else if (command === "review") await review(db);
    else if (command === "connect") await connect(db, values);
    else if (command === "prepare") await prepare(db, kind as AgentFlow, values);
    else if (command === "call") await call(db, kind as AgentFlow, values);
    else if (command === "simulate") await simulateCall(db, kind as AgentFlow, values);
    else await test(db, kind as AgentFlow, values);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
