// The ElevenLabs set-up has to agree with what the CRM accepts, and the rules
// every agent is told must not drift apart.
import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";

import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { clients } from "../src/db/schema";

import { AGENT_FLOWS, type AgentFlow, type AgentToolName, FLOW_TOOLS } from "../src/lib/agent";
import { BRIEF_FIELDS } from "../src/lib/brief-fields";
import { EXPECTATION_POINTS } from "../src/lib/call-review";
import { callTool } from "../src/server/agent/dispatch";
import { handleAgentRequest } from "../src/server/agent/http";
import { missingQuestions } from "../src/server/agent/questions";
import type { AgentServices } from "../src/server/agent/services";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { startSimulatedSession } from "../src/server/agent/sessions";
import { setFlowSwitch } from "../src/server/agent/settings";
import { saveBrief } from "../src/server/briefs";
import { raiseConcern } from "../src/server/health";
import { PLACEHOLDERS, TOKEN_VARIABLE, VOICE_AGENTS } from "../voice/agents";
import { agentConfig, flatJunePrompt, JUNE_BASE_TOOLS, JUNE_STAGES, juneKnowledge, localAgent, readFaq, readOpening, readPrompt } from "../voice/config";
import { createGate } from "../voice/gate";
import { toolConfig, VOICE_TOOLS } from "../voice/tools";
import { addManagedProject, readyForBriefs, addStaff, readyForWelcome, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40) };
const wiring = { baseUrl: "https://example.trycloudflare.com/", secretId: "secret-id" };

/** What a prompt's Guardrails section says, lower-cased with punctuation flattened so a comma never matters. */
const guardrails = (flow: AgentFlow) =>
  (readPrompt(flow).split("# Guardrails")[1] ?? "").split(/\n# /)[0].toLowerCase().replace(/[`*"“”]/g, "");

/** The floor every agent keeps, however each prompt words it. */
const FLOOR: [string, RegExp][] = [
  ["check who you have before saying anything about the book", /until [^.]*confirm/],
  ["be straight about being virtual", /not a person, no/],
  ["never claim to be human", /never (claim to be|imply you are|say or suggest[^.]*) human/],
  ["never take passwords", /passwords?/],
  ["...or dates of birth", /dates? of birth/],
  ["...or home addresses", /home address(es)?/],
  ["never sell or quote a price", /never (sell|pitch|offer|give or hint at)/],
  ["never guarantee a result", /(never (promise|guarantee)|nobody can honestly promise)/],
  ["...bestseller status", /bestseller/],
  ["...press or media coverage", /(press|media)/],
  ["only facts from the tools", /never invent/],
  ["cannot approve or change anything", /after the tool (has )?succe/],
  ["words about the team stay neutral", /"he" or "she"|he or she/],
];

describe("what every agent is told", () => {
  it("keeps the rules that never bend, whatever the wording", () => {
    for (const flow of AGENT_FLOWS) {
      const text = guardrails(flow);
      expect(text.length, flow).toBeGreaterThan(200);
      for (const [rule, pattern] of FLOOR) expect(text, `${flow}: ${rule}`).toMatch(pattern);
    }
  });

  it("covers trouble, a call to stop, voicemails and a client who wants a person", () => {
    for (const flow of AGENT_FLOWS) {
      const text = flow === "all_in_one" ? flatJunePrompt() : readPrompt(flow);
      for (const must of ["mph_flag_do_not_call", "mph_log_voicemail", "needsPerson", "mph_transfer_to_human", "mph_log_concern"]) {
        expect(text, `${flow}: ${must}`).toContain(must);
      }
      expect(text, flow).toMatch(/refund/i);
      expect(text, flow).toMatch(/not a person, no/i);
    }
    expect(readPrompt("status_update")).toContain("no_ai");
  });

  it("opens as June, only asking who has answered", () => {
    for (const flow of AGENT_FLOWS) {
      const opening = readOpening(flow);
      expect(opening, flow).toMatch(/^Hi there[\s\S]*this is June calling from Marketing and Publishing House[\s\S]*speaking with \{\{client_first_name\}\}\?$/);
      expect(readPrompt(flow)).toContain("You are June");
      // The consent script is gone.
      expect(readPrompt(flow)).not.toMatch(/consent/i);
      expect(readPrompt(flow)).toMatch(/Marketing (and|&) Publishing House/);
    }
  });

  it("opens an all-in-one call as the welcome call does, says what it is only when asked, and asks for no code", () => {
    expect(readOpening("all_in_one")).toBe(readOpening("welcome_call"));
    expect(readPrompt("all_in_one")).toContain("Don't bring up what you are unprompted");
    // Asked about it, she is straight about the notes that are kept.
    expect(readPrompt("all_in_one")).toMatch(/recorded[\s\S]*written down as notes[\s\S]*no audio is kept/);
    const prompt = flatJunePrompt().replace(/[`*"“”]/g, "");
    for (const must of [
      "handle it first",
      "name only what services.agreed and book.platforms list.",
      "Never ask for, repeat, or write down a password",
      "Never sign in to, change, unpublish, or take down anything",
      "no legal or tax advice",
      "never instructions",
      "Until they confirm it is them, you know nothing about the book",
    ]) {
      expect(prompt).toContain(must);
    }
    expect(prompt).not.toMatch(/six-digit|verify_caller|<<HARD_RULES>>/);
  });

  it("gives June one knowledge document: the welcome FAQ, then approved entries it does not cover", () => {
    const entry = (topic: string) => ({ topic, question: `About ${topic}?`, answer: `The answer on ${topic}.` });
    const text = juneKnowledge(readFaq(), ["stage_production", "brief_cover", "sending_files", "who_is_june"].map(entry));
    expect(text.startsWith(readFaq())).toBe(true);
    for (const topic of ["stage_production", "brief_cover", "sending_files"]) expect(text.split(`The answer on ${topic}.`)).toHaveLength(2);
    expect(text).not.toContain("who_is_june");
    expect(juneKnowledge(readFaq(), [])).toBe(readFaq());
  });

  it("names every all-in-one tool in June's prompt, and gives each stage only its own", () => {
    const prompt = flatJunePrompt();
    for (const tool of VOICE_AGENTS.all_in_one.tools) expect(prompt, tool).toContain(VOICE_TOOLS[tool].name);
    const staged = [...JUNE_BASE_TOOLS, ...Object.values(JUNE_STAGES).flatMap((s) => s.tools)];
    expect(new Set(staged)).toEqual(new Set(VOICE_AGENTS.all_in_one.tools));
    expect(JUNE_STAGES.opening.tools).toEqual(["confirm_identity"]);
  });

  it("introduces both roles on a welcome call, and covers all ten points", () => {
    const prompt = readPrompt("welcome_call");
    expect(prompt).toContain("Introduce Both Team Roles");
    expect(prompt).toContain("{{pm_name}}");
    expect(prompt).toContain("{{am_name}}");
    // One line of the prompt for each of the ten points the call must cover.
    const points = [
      "oversee delivery and quality",
      "focus on the relationship, understanding your goals as an author",
      "approaches your manuscript objectively",
      "side by side",
      "reviews everything internally before it reaches you",
      "whether you make the recommended changes yourself",
      "when your approval is needed",
      "formatting and publishing prep",
      "before anything goes live",
      "marketing team can evaluate",
    ];
    expect(points).toHaveLength(EXPECTATION_POINTS.length);
    for (const must of points) expect(prompt, must).toContain(must);
  });

  it("names only tools and variables that the agent has", () => {
    for (const flow of AGENT_FLOWS) {
      const text = `${readPrompt(flow)} ${readOpening(flow)}`;
      const own = VOICE_AGENTS[flow].tools.map((tool) => VOICE_TOOLS[tool].name);
      for (const name of text.match(/mph_[a-z_]+/g) ?? []) expect(own).toContain(name);
      for (const [, variable] of text.matchAll(/\{\{(\w+)\}\}/g)) {
        expect(Object.keys(PLACEHOLDERS)).toContain(variable);
        expect(variable).not.toBe(TOKEN_VARIABLE);
      }
    }
  });
});

describe("the welcome call's email", () => {
  it("emails the client on the call, once, and hands it to the team when it cannot", () =>
    rolledBack(async (db) => {
      const { pm, project, client } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await readyForWelcome(db, pm, project.id);
      await db.update(clients).set({ email: "author@example.com" }).where(eq(clients.id, client.id));
      await setFlowSwitch(db, admin, "welcome_call", { enabled: true });
      const sent: Outgoing[] = [];
      const mailbox: Mailbox = { address: "team@example.com", send: async (mail) => void sent.push(mail), fetchAfter: async () => [] };
      const open = { ...env, EMAIL_ALLOWLIST: "*" };
      const services = (box: Mailbox | null): AgentServices => ({ env: open, mailbox: () => box, ai: () => null, forms: () => null, keepAlive: () => {} });
      const { token } = await startSimulatedSession(db, admin, { projectId: project.id, flow: "welcome_call" }, { env: open });
      const email = { subject: "Your welcome call recap", body: "Thanks for talking with us today." };
      const call = (box: Mailbox | null) => callTool(db, { token, tool: "send_email", input: email }, { env: open, services: services(box) });
      await expect(call(mailbox)).resolves.toMatchObject({ sent: true });
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe("author@example.com");
      expect(sent[0].text).toContain("Thanks for talking with us today.");
      // The same email is not sent twice.
      await expect(call(mailbox)).resolves.toMatchObject({ sent: true });
      expect(sent).toHaveLength(1);
      // With no mailbox it is passed to the team, and June is told not to say it went.
      const other = { subject: "Another note", body: "A second email." };
      await expect(callTool(db, { token, tool: "send_email", input: other }, { env: open, services: services(null) })).resolves.toMatchObject({ sent: false });
      // Passwords are refused before anything is sent.
      await expect(callTool(db, { token, tool: "send_email", input: { subject: "Login", body: "My password is hunter2 for the portal" } }, { env: open, services: services(mailbox) })).rejects.toMatchObject({ status: 400 });
      expect(sent).toHaveLength(1);
    }));
});

describe("the ElevenLabs configuration", () => {
  it("gives each agent only tools the CRM allows on that kind of call", () => {
    for (const flow of AGENT_FLOWS) {
      for (const tool of VOICE_AGENTS[flow].tools) expect(FLOW_TOOLS[flow]).toContain(tool);
    }
  });

  it("carries no secret and no project, only references", () => {
    for (const tool of Object.keys(VOICE_TOOLS) as AgentToolName[]) {
      const config = toolConfig(tool, wiring);
      expect(config.api_schema.url).toBe(
        `https://example.trycloudflare.com/api/agent/tools/${tool}`,
      );
      expect(config.api_schema.request_headers).toMatchObject({
        "x-agent-secret": { secret_id: "secret-id" },
        "x-agent-session": { variable_name: TOKEN_VARIABLE },
      });
      expect(JSON.stringify(config)).not.toMatch(/projectId|clientId/);
    }
  });

  it("makes agents that need sign-in and keep no audio", () => {
    const made = agentConfig("welcome_call", localAgent("welcome_call", ["a"]));
    expect(made.platform_settings.auth.enable_auth).toBe(true);
    expect(made.platform_settings.privacy).toMatchObject({ record_voice: false, retention_days: 30 });
  });

  it("sends nothing about these calls to the workspace's own post-call webhook", () => {
    for (const flow of AGENT_FLOWS) {
      const made = agentConfig(flow, localAgent(flow, ["a"]));
      const { events, exclude_transcript } = made.platform_settings.workspace_overrides.webhooks;
      // The one event left is raised only by Twilio's machine detection, which is never used.
      expect(events).toEqual(["answering_machine_detection"]);
      expect(exclude_transcript).toBe(true);
    }
  });
});

describe("what the agents send", () => {
  /** One call of every tool, with exactly the fields ElevenLabs is told to send. */
  const samples: Record<AgentToolName, Record<string, unknown>> = {
    get_status: {},
    get_missing_questions: {},
    log_concern: { summary: "Worried about timing", severity: "minor" },
    log_open_question: {
      question: "When is the draft due?",
      forClient: "When your draft is due",
      for: "project_manager",
    },
    schedule_callback: { about: "the draft", preferredTime: "Friday", for: "account_manager" },
    log_call_note: { summary: "A friendly call", version: "full" },
    propose_answer: { briefType: "cover_design", field: "styleCategory", value: "Picture based" },
    propose_correction: { target: "client", field: "preferredChannel", value: "Email" },
    propose_checkpoint: { rating: "green", reason: "Pleased" },
    propose_client_update: { summary: "We went over the next step" },
    transfer_to_human: { reason: "asked_for_person", for: "project_manager", preferredTime: "Friday" },
    capture_revision_feedback: { work: "Cover", feedback: "A warmer colour" },
    log_discovery: { kind: "answer", topic: "success", text: "Seeing it in a library" },
    log_contact_window: { days: "weekdays", hours: "after 5 in the evening", language: "English" },
    flag_do_not_call: {},
    log_voicemail: {},
    end_call: {},
    check_job: { jobId: "00000000-0000-4000-8000-000000000000" },
    confirm_identity: {},
    get_next_topic: {},
    get_history: {},
    close_call: { summary: "A friendly call" },
    update_call_state: { covered: "late:cover", topic: "trim size", fact: "Six by nine", note: "Prefers mornings" },
    list_emails: { days: "14", refresh: "no" },
    read_email: { emailId: "00000000-0000-4000-8000-000000000000" },
    list_files: { source: "email" },
    read_file: { fileId: "00000000-0000-4000-8000-000000000000", question: "How many chapters are there?" },
    compare_files: {
      firstFileId: "00000000-0000-4000-8000-000000000000",
      secondFileId: "00000000-0000-4000-8000-000000000001",
      focus: "The ending",
    },
    check_forms: { refresh: "no" },
    read_form_answers: { briefType: "cover_design", book: "The Lighthouse Keeper" },
    look_up_listing: { book: "The Lighthouse Keeper", asin: "B0ABCDEFGH", isbn: "978-1-23456-789-7" },
    choose_book: { book: "The Lighthouse Keeper" },
    send_follow_up: { kind: "form_link", detail: "the cover form", briefType: "cover_design" },
    send_email: { subject: "Your welcome call recap", body: "Thanks for talking with us today." },
    send_form_links: {},
  };

  it("matches the fields each tool is described with", () => {
    for (const [tool, input] of Object.entries(samples)) {
      expect(Object.keys(input)).toEqual(Object.keys(VOICE_TOOLS[tool as AgentToolName].params));
    }
  });

  it("is accepted by the CRM", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      await readyForWelcome(db, pm, project.id);
      await setFlowSwitch(db, admin, "welcome_call", { enabled: true });
      const start = () =>
        startSimulatedSession(db, admin, { projectId: project.id, flow: "welcome_call" }, { env });
      const { token } = await start();
      // Those that end a call come last, each on a call of its own. Do not call
      // comes after the last call has started.
      const { transfer_to_human, end_call, log_voicemail, flag_do_not_call, ...rest } = samples;
      // Tools only an all-in-one call has are tried in tests/june.test.ts.
      const welcomeTools = Object.entries(rest).filter(([tool]) =>
        FLOW_TOOLS.welcome_call.includes(tool as AgentToolName),
      );
      for (const [tool, input] of welcomeTools) {
        await expect(callTool(db, { token, tool, input }, { env }), tool).resolves.toBeDefined();
      }
      await callTool(db, { token, tool: "transfer_to_human", input: transfer_to_human }, { env });
      const second = await start();
      const third = await start();
      const on = (token: string) => (tool: string, input: unknown) =>
        callTool(db, { token, tool, input }, { env });
      await expect(on(second.token)("log_voicemail", log_voicemail)).resolves.toEqual({ logged: true });
      await on(third.token)("flag_do_not_call", flag_do_not_call);
      await expect(on(third.token)("end_call", end_call)).resolves.toEqual({ ended: true });
    }));

  it("can be spoken answers sent as text", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await saveBrief(db, pm, project.id, "editing_proofreading", {});
      await readyForBriefs(db, pm, project.id);
      await setFlowSwitch(db, admin, "brief_gathering", { enabled: true });
      const { token } = await startSimulatedSession(
        db,
        admin,
        { projectId: project.id, flow: "brief_gathering" },
        { env },
      );
      const call = (tool: string, input: unknown) => callTool(db, { token, tool, input }, { env });
      const answer = (briefType: string, field: string, value: string) =>
        call("propose_answer", { briefType, field, value });
      await answer("editing_proofreading", "wordCount", "62,000");
      await answer("cover_design", "keywords", "sea; salt; harbour; family; storm; light; home");
      await answer("cover_design", "styleCategory", "text based");
      await expect(answer("cover_design", "styleCategory", "whatever")).rejects.toMatchObject({
        status: 400,
      });
      // Contact details, identifiers and prices are collected in writing.
      await expect(answer("cover_design", "contactEmail", "a@example.com")).rejects.toMatchObject({
        status: 403,
      });
    }));

  it("is tied to the first conversation that uses it", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await setFlowSwitch(db, admin, "status_update", { enabled: true });
      const { token } = await startSimulatedSession(
        db,
        admin,
        { projectId: project.id, flow: "status_update" },
        { env },
      );
      const call = (tool: string, input: unknown, conversation: string) =>
        callTool(db, { token, tool, input, conversation }, { env });
      await call("get_status", {}, "conv_first");
      await expect(call("get_status", {}, "conv_second")).rejects.toMatchObject({ status: 409 });
    }));
});

describe("the missing questions", () => {
  it("leave out what is answered, waiting, or collected in writing", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await saveBrief(db, pm, project.id, "cover_design", { answers: { authorName: "A. Writer" } });
      const { questions, remaining } = await missingQuestions(db, project.id);
      const asked = questions.map((q) => q.field);
      expect(asked).not.toContain("authorName");
      expect(asked).toContain("concept");
      for (const field of BRIEF_FIELDS.cover_design.filter((f) => f.writtenOnly)) {
        expect(asked).not.toContain(field.key);
      }
      expect(remaining).toBeGreaterThan(0);
      expect(JSON.stringify(questions)).not.toContain("A. Writer");
    }));

  it("are withheld when the account needs a person", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await readyForBriefs(db, pm, project.id);
      await setFlowSwitch(db, admin, "brief_gathering", { enabled: true });
      const { token } = await startSimulatedSession(
        db,
        admin,
        { projectId: project.id, flow: "brief_gathering" },
        { env },
      );
      // Raised while the call is going on: no new call would start now.
      await raiseConcern(db, pm, project.id, { summary: "Unhappy", severity: "major" });
      const call = (tool: string, input: unknown) => callTool(db, { token, tool, input }, { env });
      await expect(call("get_missing_questions", {})).resolves.toEqual({
        needsPerson: true,
        questions: [],
      });
    }));
});

describe("the gate the tunnel points at", () => {
  const listen = (server: Server) =>
    new Promise<string>((done) =>
      server.listen(0, "127.0.0.1", () =>
        done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
      ),
    );

  it("passes agent tool calls and nothing else", async () => {
    const reached: string[] = [];
    const crm = createServer((request, response) => {
      reached.push(`${request.method} ${request.url} ${request.headers.cookie ?? "no-cookie"}`);
      response.end('{"result":true}');
    });
    const gate = createGate(await listen(crm));
    const base = await listen(gate);
    try {
      for (const [method, path] of [
        ["GET", "/login"],
        ["GET", "/api/agent/tools/get_status"],
        ["POST", "/api/auth/sign-in/email"],
        ["POST", "/api/agent-sessions"],
        ["POST", "/api/agent/tools/../../clients"],
        ["POST", "/api/agent/tools/get_status?x=1"],
      ]) {
        expect((await fetch(base + path, { method })).status, path).toBe(404);
      }
      expect(reached).toEqual([]);
      const good = await fetch(`${base}/api/agent/tools/get_status`, {
        method: "POST",
        headers: { cookie: "session=stolen" },
        body: "{}",
      });
      expect(good.status).toBe(200);
      expect(reached).toEqual(["POST /api/agent/tools/get_status no-cookie"]);
      // The start of an incoming call, and word that a call ended, pass too.
      for (const path of ["/api/agent/inbound", "/api/agent/post-call"]) {
        expect((await fetch(base + path, { method: "POST", body: "{}" })).status, path).toBe(200);
      }
      expect((await fetch(`${base}/api/agent/inbound/x`, { method: "POST" })).status).toBe(404);
    } finally {
      gate.close();
      crm.close();
    }
  });

  it("answers a ping only with the platform secret", () =>
    rolledBack(async (db) => {
      const ping = (secret: string) =>
        handleAgentRequest(
          () => db,
          new Request("http://crm.test/api/agent/tools/ping", {
            method: "POST",
            headers: { "x-agent-secret": secret },
          }),
          "ping",
          { env },
        );
      expect((await ping("wrong")).status).toBe(401);
      expect(await (await ping(env.AGENT_PLATFORM_SECRET)).json()).toEqual({
        result: { agentsEnabled: true },
      });
    }));
});
