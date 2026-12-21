// The CRM AI's hardening: the planner's window in the client's own hours, the end of a long call
// kept, every model call counted under its real model, the shared ledger in the context, the
// daily digest's errors, tokens and decisions, the standard reminder while the AI is out, an
// unverified email that moves nothing by itself, and nothing ever done twice.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import type { Db } from "../src/db/client";
import { agentProposals, agentSessions, aiActions, aiRuns, clients, emails, projects, scheduledCalls, tasks } from "../src/db/schema";
import { AGENT_FLOWS } from "../src/lib/agent";
import { saveBrief } from "../src/server/briefs";
import { setFlowSwitch } from "../src/server/agent/settings";
import { createSession } from "../src/server/agent/sessions";
import { sendAutoEmail } from "../src/server/ai/actions";
import { fitTranscript } from "../src/server/ai/after-call";
import { setMaster } from "../src/server/ai/autopilot";
import { planCall } from "../src/server/ai/calls";
import { CHECKER_PROMPT } from "../src/server/ai/checker";
import { buildProjectContext, contextHash, renderContext } from "../src/server/ai/context";
import { buildDigest, formatDigest } from "../src/server/ai/digest";
import { CLASSIFIER_PROMPT, handleInbound, WRITER_PROMPT } from "../src/server/ai/outreach";
import { progressProject } from "../src/server/ai/progress";
import { clipToLimits, type AiProvider, type AiRequest } from "../src/server/ai/provider";
import { tokensUsedOn } from "../src/server/ai/usage";
import { createTask } from "../src/server/tasks";
import { updateLead } from "../src/server/leads";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { updateProject } from "../src/server/projects";
import { runReminders } from "../src/server/reminders";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// 2026-11-04 is a Wednesday. The business zone is UTC here.
const NOW = new Date("2026-11-04T10:00:00Z");
const CLIENT = "client@example.invalid";
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", EMAIL_ALLOWLIST: CLIENT, BUSINESS_HOURS: "09:00-18:00" };
const CONFIG = { enabled: true, analysisModel: "test-pro", fastModel: "test-fast" };

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await updateLead(db, made.pm, made.client.id, { email: CLIENT });
  await db.update(clients).set({ timeZone: "UTC" }).where(eq(clients.id, made.client.id));
  await setMaster(db, admin, { enabled: true });
  return { ...made, am, admin };
}

const REPLY = {
  type: "send_email",
  intent: "reply",
  subject: "Re: Where is my cover?",
  body: "Hello Ada, your cover is with our designer, and a team member will come back to you with more.",
  rationale: "The client asked where the cover stands.",
  evidence: ["Deliverables"],
};

function model() {
  const asked: AiRequest[] = [];
  const provider: AiProvider = {
    async generate(request) {
      asked.push(request);
      const answer =
        request.system === CLASSIFIER_PROMPT
          ? { intent: "question_status", confidence: 0.95, upset: false }
          : request.system === CHECKER_PROMPT
            ? { safe_to_send: true, problems: [] }
            : request.system === WRITER_PROMPT
              ? { actions: [REPLY] }
              : { actions: [] };
      return { text: JSON.stringify(answer), inputTokens: request.system === CHECKER_PROMPT ? 7 : 10, outputTokens: 5 };
    },
  };
  return { provider, asked };
}

function mailbox() {
  const sent: Outgoing[] = [];
  const box: Mailbox = { address: "company@example.com", send: async (m) => void sent.push(m), fetchAfter: async () => [] };
  return { box, sent };
}

let counter = 0;
async function clientWrites(db: Db, projectId: string, extra: Partial<typeof emails.$inferInsert> = {}) {
  counter += 1;
  const [mail] = await db
    .insert(emails)
    .values({
      state: "received",
      address: CLIENT,
      subject: "Where is my cover?",
      body: "Hello, where is my cover?",
      messageId: `<hardening-${counter}@example.invalid>`,
      senderVerified: true,
      projectId,
      occurredAt: new Date(NOW.getTime() - 3_600_000),
      ...extra,
    })
    .returning();
  return mail;
}

const writing = (db: Db, provider: AiProvider, box: Mailbox | null, now = NOW) => ({
  db,
  provider,
  config: CONFIG,
  mailbox: box ? () => box : null,
  env: ENV,
  now,
});

describe("the call planner", () => {
  it("makes the call window in the client's own hours, not the business zone's", () =>
    rolledBack(async (db) => {
      const made = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      for (const name of AGENT_FLOWS) await setFlowSwitch(db, admin, name, { enabled: true });
      await setMaster(db, admin, { enabled: true });
      await db.update(clients).set({ phone: "+12076002250", timeZone: "America/New_York" }).where(eq(clients.id, made.client.id));
      await db.update(projects).set({ createdAt: new Date("2026-09-01T00:00:00Z") }).where(eq(projects.id, made.project.id));
      const provider: AiProvider = {
        generate: async () => ({
          text: JSON.stringify({ actions: [{ type: "queue_call", flow: "status_update", rationale: "It has been a while.", evidence: [] }] }),
          inputTokens: 1,
          outputTokens: 1,
        }),
      };
      // Monday 15:00 UTC is 10:00 in New York, where call hours end at 18:00 (23:00 UTC).
      const now = new Date("2026-11-02T15:00:00Z");
      const env = { AI_ENABLED: "true", AI_AUTONOMY: "true", AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40), CALL_ALLOWLIST: "+12076002250" };
      expect(await planCall(db, provider, CONFIG, made.project.id, { now, env })).toMatchObject({ status: "done" });
      const [call] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, made.project.id));
      expect(call.earliestAt.toISOString()).toBe("2026-11-02T15:00:00.000Z");
      expect(call.latestAt.toISOString()).toBe("2026-11-02T23:00:00.000Z");
    }));
});

describe("a long call", () => {
  it("keeps its end when it is cut to fit: the requests and the goodbye", () => {
    const lines = Array.from({ length: 400 }, (_, i) => ({ speaker: i % 2 ? ("caller" as const) : ("agent" as const), text: `Line ${i} of small talk about the weather.` }));
    lines.push({ speaker: "caller", text: "Please email me the cover form. Bye!" });
    const text = fitTranscript(lines, 2000);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).toContain("Please email me the cover form. Bye!");
    expect(text).not.toContain("Line 0 of");
    expect(text.startsWith("[The start of the call is left out to fit.]\n")).toBe(true);
    // A short call is left whole.
    expect(fitTranscript(lines.slice(0, 2))).toBe("June: Line 0 of small talk about the weather.\nClient: Line 1 of small talk about the weather.");
  });
});

describe("the project context", () => {
  it("reads an earlier call's digest, carries the shared ledger, and fences what people wrote", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent" });
      const { session } = await createSession(db, { projectId: project.id, flow: "status_update", mode: "phone", verification: "verified", now: new Date(NOW.getTime() - 7_200_000) });
      await db
        .update(agentSessions)
        .set({
          endedAt: new Date(NOW.getTime() - 3_600_000),
          endReason: "completed",
          connected: true,
          digest: { summary: "The client asked about the cover.", topics: [], confirmed: [], weSaidWeWould: ["Send the cover form"], openQuestions: ["Which font?"], mood: "worried" },
        })
        .where(eq(agentSessions.id, session.id));

      const context = await buildProjectContext(db, project.id, NOW);
      expect(context.facts.calls[0]).toMatchObject({ reached: true, mood: "worried", openQuestions: ["Which font?"] });
      expect(context.untrusted.ledger.touchpoints.some((t) => t.channel === "call" && t.about.includes("asked about the cover"))).toBe(true);
      expect(context.untrusted.ledger.commitments.some((c) => c.what.includes("Send the cover form"))).toBe(true);
      expect(context.untrusted.ledger.risks).toBeDefined();
      const rendered = renderContext(context);
      const fenceAt = rendered.indexOf("<untrusted>");
      expect(rendered.indexOf("Which font?")).toBeLessThan(fenceAt);
      expect(rendered.indexOf("Send the cover form")).toBeGreaterThan(fenceAt);
      // The briefing the AI writes itself does not make it read the book again.
      expect(contextHash({ ...context, untrusted: { ...context.untrusted, ledger: { ...context.untrusted.ledger, risks: { priority: "high", summary: "x", risks: [], openConcerns: 0, majorConcerns: 0 } } } })).toBe(contextHash(context));
    }));
});

describe("what the AI costs", () => {
  it("counts the sorting and the second check under the model that answered", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const mail = await clientWrites(db, project.id);
      const { box, sent } = mailbox();
      await handleInbound(writing(db, model().provider, box), mail.id);
      expect(sent).toHaveLength(1);
      const runs = await db.select().from(aiRuns).where(eq(aiRuns.projectId, project.id));
      const by = (job: string) => runs.find((r) => r.job === job);
      expect(by("classify")).toMatchObject({ model: "test-fast", inputTokens: 10, outputTokens: 5 });
      expect(by("checker")).toMatchObject({ model: "test-fast", inputTokens: 7, outputTokens: 5, inputHash: `reply:${mail.id}` });
      expect(by("inbound")).toMatchObject({ model: "test-pro", inputTokens: 10, outputTokens: 5 });
      expect(await tokensUsedOn(db, { now: NOW })).toBe(15 + 12 + 15);
    }));
});

describe("the daily digest", () => {
  it("shows the day's model errors, the tokens against the budget, and how people decided", () =>
    rolledBack(async (db) => {
      const { project, admin } = await setUp(db);
      const run = (values: Partial<typeof aiRuns.$inferInsert>) =>
        db.insert(aiRuns).values({ job: "inbound", projectId: project.id, inputHash: "k", model: "m", promptVersion: "v", createdAt: NOW, ...values });
      await run({ error: "The model did not answer in JSON" });
      await run({ error: "Timed out" });
      await run({ job: "progress", error: "Timed out" });
      await run({ inputTokens: 600, outputTokens: 400 });
      const proposal = (status: "pending" | "approved" | "rejected", kind: "email_draft" | "task_suggestion") =>
        db.insert(agentProposals).values({
          source: "system",
          projectId: project.id,
          status,
          ...(status === "pending" ? {} : { decidedById: admin.id, decidedAt: NOW }),
          payload:
            kind === "email_draft"
              ? { kind, to: CLIENT, subject: "Hi", text: "Hello", reason: "" }
              : { kind, key: `k-${status}-${Math.random()}`, title: "A card", description: "", reason: "", evidence: [], priority: "low" },
          createdAt: new Date(NOW.getTime() - 86_400_000),
        });
      await proposal("approved", "email_draft");
      await proposal("approved", "email_draft");
      await proposal("rejected", "email_draft");
      await proposal("pending", "task_suggestion");

      const digest = await buildDigest(db, { now: NOW, env: { AI_DAILY_TOKEN_BUDGET: "900" } });
      expect(digest.errors).toEqual([{ job: "inbound", count: 2 }, { job: "progress", count: 1 }]);
      expect(digest.tokens).toEqual({ used: 1000, budget: 900, reached: true });
      const drafts = digest.decisions.find((d) => d.kind === "email_draft");
      expect(drafts).toMatchObject({ approved: 2, rejected: 1, pending: 0 });
      expect(drafts?.approvalRate).toBeCloseTo(2 / 3);
      expect(digest.decisions.find((d) => d.kind === "task_suggestion")).toMatchObject({ pending: 1, approvalRate: null });
      const text = formatDigest(digest);
      expect(text).toContain("Model errors: inbound 2, progress 1");
      expect(text).toContain("1,000 of 900, so the AI stopped for the day");
      expect(text).toContain("Emails to approve: 2 approved, 1 rejected, 0 waiting, 67% approved");
    }));
});

describe("a reminder while the AI cannot write", () => {
  const env = { ...ENV, GOOGLE_FORM_COVER_LINK: "https://forms.test/cover?e=client@example.invalid" };
  const remind = async (db: Db, aiAvailable: boolean) => {
    const made = await setUp(db);
    await saveBrief(db, made.pm, made.project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
    return runReminders(db, { now: new Date("2026-11-03T11:00:00Z"), env, aiAvailable });
  };

  it("gets the standard draft for a person", () =>
    rolledBack(async (db) => {
      expect(await remind(db, false)).toMatchObject([{ level: 1, draft: true }]);
    }));

  it("is left to the AI while it can write", () =>
    rolledBack(async (db) => {
      expect(await remind(db, true)).toMatchObject([{ level: 1, draft: false }]);
    }));
});

describe("an email nobody could verify", () => {
  it("moves no card by itself: the change waits for a person", () =>
    rolledBack(async (db) => {
      const { project, pm } = await setUp(db);
      const card = await createTask(db, pm, project.id, { title: "Prepare the files", estimatedHours: 1, priority: "medium", ownerId: pm.id, startDate: "2026-11-05", dueDate: "2026-11-12" });
      await clientWrites(db, project.id, { senderVerified: false, occurredAt: new Date(NOW.getTime() - 2 * 3_600_000) });
      const provider: AiProvider = {
        generate: async () => ({
          text: JSON.stringify({ actions: [{ type: "update_card", cardId: card.id, stage: "in_progress", rationale: "The client says it started.", evidence: ["Email"] }] }),
          inputTokens: 1,
          outputTokens: 1,
        }),
      };
      expect(await progressProject(db, provider, CONFIG, project.id, { now: NOW, env: ENV })).toMatchObject({ notes: ["suggested a change"] });
      const [after] = await db.select().from(tasks).where(eq(tasks.id, card.id));
      expect(after.stage).toBe("todo");
      const [action] = await db.select().from(aiActions).where(and(eq(aiActions.projectId, project.id), eq(aiActions.kind, "card_changes")));
      expect(action).toMatchObject({ decision: "queued" });
      expect(action.reason).toContain("could not be verified");
    }));
});

describe("something that must never happen twice", () => {
  it("is sent once under its key, even when two tries race", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const { box, sent } = mailbox();
      const request = { projectId: project.id, to: CLIENT, subject: "Hello", body: "Hello Ada.", intent: "nudge" as const, rationale: "A reminder.", key: "nudge:test-key", now: NOW, env: ENV };
      expect(await sendAutoEmail(db, box, request)).toMatchObject({ sent: true });
      expect(await sendAutoEmail(db, box, request)).toMatchObject({ sent: false, duplicate: true });
      expect(sent).toHaveLength(1);
      const logged = await db.select().from(aiActions).where(eq(aiActions.idempotencyKey, "nudge:test-key"));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ decision: "executed", summary: 'Sent "Hello" to the client' });
    }));

  it("is not answered again when the same email is read a second time", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const mail = await clientWrites(db, project.id);
      const { box, sent } = mailbox();
      const { provider, asked } = model();
      await handleInbound(writing(db, provider, box), mail.id);
      expect(sent).toHaveLength(1);
      // As if the worker stopped after sending and before it wrote down that it had read the email.
      await db.delete(aiRuns).where(and(eq(aiRuns.inputHash, mail.id), eq(aiRuns.job, "inbound")));
      const before = asked.length;
      expect(await handleInbound(writing(db, provider, box), mail.id)).toMatchObject({ status: "done" });
      expect(sent).toHaveLength(1);
      // Only the sorting ran again: nothing was written or checked a second time.
      expect(asked.slice(before).map((r) => r.system)).toEqual([CLASSIFIER_PROMPT]);
    }));
});

describe("what the model is sent", () => {
  it("leaves out length limits, which made the analysis schema too big to serve, but still checks them", async () => {
    const { jsonSchemaOf } = await import("../src/server/ai/provider");
    const { analysisResult, MAX_FLAGS } = await import("../src/lib/ai-analysis");
    const sent = JSON.stringify(jsonSchemaOf(analysisResult));
    for (const limit of ["minLength", "maxLength", "minItems", "maxItems"]) expect(sent).not.toContain(`"${limit}"`);
    // The fields and their choices are all still there.
    expect(sent).toContain('"suggestedComments"');
    expect(sent).toContain('"handoff"');
    // An answer over a limit is still refused when it comes back.
    const flag = { kind: "ambiguity", title: "t", detail: "d", evidence: ["Handoff"], severity: "low" };
    const tooMany = { summary: "s", flags: Array(MAX_FLAGS + 1).fill(flag), suggestedTasks: [] };
    expect(analysisResult.safeParse({ ...tooMany, flags: tooMany.flags.slice(1) }).success).toBe(true);
    expect(analysisResult.safeParse(tooMany).success).toBe(false);
  });
});

describe("an answer over a limit", () => {
  it("is cut to the limit instead of being refused, and nothing is added", () => {
    const shape = z.object({
      quote: z.string().max(5),
      tags: z.array(z.string().max(3)).max(2),
      note: z.string().max(4).nullable(),
      item: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("a"), text: z.string().max(2) }),
        z.object({ kind: z.literal("b"), text: z.string().max(6) }),
      ]),
    });
    const clipped = clipToLimits(
      { quote: "abcdefgh", tags: ["one", "twoo", "three"], note: "longer", item: { kind: "b", text: "abcdefghij" } },
      z.toJSONSchema(shape, { target: "draft-7" }) as never,
    );
    expect(clipped).toEqual({ quote: "abcde", tags: ["one", "two"], note: "long", item: { kind: "b", text: "abcdef" } });
    expect(shape.safeParse(clipped).success).toBe(true);
  });
});
