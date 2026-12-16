import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { aiHarnessRuns, aiHarnessSteps, aiRuns } from "../src/db/schema";
import { afterAnswer, freshBreaker, isPaused } from "../src/lib/ai-guard";
import { setHandsOff, setMaster, setMode } from "../src/server/ai/autopilot";
import { defineTool, policyHooks, runHarness } from "../src/server/ai/harness";
import {
  AiError,
  type AiProvider,
  type AiTurnRequest,
  type AiTurnResponse,
  guardedProvider,
} from "../src/server/ai/provider";
import { summariseUsage } from "../src/server/ai/usage";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const NOW = new Date("2026-12-16T10:00:00Z");

function scriptProvider(turns: AiTurnResponse[]) {
  const requests: AiTurnRequest[] = [];
  let index = 0;
  const provider: AiProvider = {
    async generate() {
      throw new Error("generate() should not be called by harness");
    },
    async generateTurn(request) {
      requests.push(structuredClone(request));
      const next = turns[index++];
      if (!next) throw new Error(`Unexpected extra turn ${index}`);
      return next;
    },
  };
  return { provider, requests };
}

describe("ai harness foundation", () => {
  it("runs a multi-turn read -> write -> final answer loop, preserves thoughtSignature, and records usage", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const rawSig = [{ thoughtSignature: "sig_abc123", functionCall: { id: "c1", name: "read_note", args: { id: "n1" } } }];
      const { provider, requests } = scriptProvider([
        {
          text: "",
          toolCalls: [{ id: "c1", name: "read_note", args: { id: "n1" } }],
          rawParts: rawSig,
          inputTokens: 120,
          cachedInputTokens: 40,
          outputTokens: 30,
        },
        {
          text: "",
          toolCalls: [{ id: "c2", name: "write_note", args: { note: "Reviewed cover" } }],
          inputTokens: 160,
          cachedInputTokens: 90,
          outputTokens: 25,
        },
        {
          text: "All done.",
          toolCalls: [],
          inputTokens: 180,
          cachedInputTokens: 110,
          outputTokens: 15,
        },
      ]);

      let wrote = "";
      const result = await runHarness(db, provider, {
        agent: "test_coordinator",
        projectId: project.id,
        trigger: "manual",
        triggerKey: "t1",
        model: "gemini-3.5-flash",
        promptVersion: "v1",
        system: "You are a test coordinator.",
        initialUserMessage: "Check note n1 and write a summary.",
        tools: [
          defineTool({
            name: "read_note",
            description: "Reads a note",
            access: "read",
            schema: z.strictObject({ id: z.string().min(1) }),
            async execute(_ctx, { id }) {
              return { ok: true, output: { id, body: "Cover looks good" } };
            },
          }),
          defineTool({
            name: "write_note",
            description: "Writes a note",
            access: "write",
            schema: z.strictObject({ note: z.string().min(1) }),
            async execute(_ctx, { note }) {
              wrote = note;
              return { ok: true, verdict: "executed", output: { saved: true } };
            },
          }),
        ],
        now: NOW,
      });

      expect(result.status).toBe("completed");
      expect(result.text).toBe("All done.");
      expect(result.stepsUsed).toBe(3);
      expect(result.inputTokens).toBe(460);
      expect(result.cachedInputTokens).toBe(240);
      expect(result.outputTokens).toBe(70);
      expect(wrote).toBe("Reviewed cover");

      // Turn 2 must echo turn 1's rawParts (preserving thoughtSignature) verbatim
      expect(requests[1].messages[1]).toMatchObject({ role: "model", rawParts: rawSig });

      const [runRow] = await db.select().from(aiHarnessRuns).where(eq(aiHarnessRuns.id, result.runId!));
      expect(runRow.status).toBe("completed");
      expect(runRow.cachedInputTokens).toBe(240);

      const steps = await db
        .select()
        .from(aiHarnessSteps)
        .where(eq(aiHarnessSteps.runId, result.runId!))
        .orderBy(asc(aiHarnessSteps.stepIndex));
      expect(steps.map((s) => s.kind)).toEqual([
        "user",
        "model",
        "tool_call",
        "tool_result",
        "model",
        "tool_call",
        "tool_result",
        "model",
      ]);

      const [aiRun] = await db.select().from(aiRuns).where(eq(aiRuns.projectId, project.id));
      expect(aiRun.job).toBe("harness:test_coordinator");
      expect(aiRun.cachedInputTokens).toBe(240);

      const usage = await summariseUsage(db, new Date(NOW.getTime() - 60_000));
      expect(usage.find((u) => u.job === "harness:test_coordinator")?.cachedInputTokens).toBe(240);
    }));

  it("short-circuits write tools via policyHooks when autopilot mode is off", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { project } = await addManagedProject(db);
      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "card_changes", { mode: "off" });

      let executed = false;
      const { provider, requests } = scriptProvider([
        {
          text: "",
          toolCalls: [{ id: "c1", name: "add_card", args: { title: "Follow up" } }],
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 10,
        },
        {
          text: "Skipped because policy is off.",
          toolCalls: [],
          inputTokens: 60,
          cachedInputTokens: 0,
          outputTokens: 10,
        },
      ]);

      const result = await runHarness(db, provider, {
        agent: "test_policy",
        projectId: project.id,
        trigger: "manual",
        model: "gemini-3.5-flash",
        promptVersion: "v1",
        system: "Test",
        initialUserMessage: "Add a card.",
        hooks: policyHooks(db, { env: { AI_AUTONOMY: "true" }, now: NOW }),
        tools: [
          defineTool({
            name: "add_card",
            description: "Adds a card",
            access: "write",
            autopilotKind: "card_changes",
            schema: z.strictObject({ title: z.string() }),
            async execute() {
              executed = true;
              return { ok: true };
            },
          }),
        ],
        now: NOW,
      });

      expect(executed).toBe(false);
      expect(result.status).toBe("completed");
      expect(requests[1].messages[2]).toMatchObject({
        role: "tool",
        results: [{ id: "c1", name: "add_card", error: expect.stringContaining("switched off") }],
      });

      const steps = await db
        .select()
        .from(aiHarnessSteps)
        .where(eq(aiHarnessSteps.runId, result.runId!))
        .orderBy(asc(aiHarnessSteps.stepIndex));
      expect(steps.some((s) => s.kind === "hook_blocked" && s.toolName === "add_card")).toBe(true);
    }));

  it("feeds Zod argument validation errors back to the model so it can self-correct", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const { provider, requests } = scriptProvider([
        {
          text: "",
          toolCalls: [{ id: "c1", name: "lookup", args: { count: "not-a-number" } }],
          inputTokens: 40,
          cachedInputTokens: 0,
          outputTokens: 10,
        },
        {
          text: "",
          toolCalls: [{ id: "c2", name: "lookup", args: { count: 3 } }],
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 10,
        },
        {
          text: "Got 3 items.",
          toolCalls: [],
          inputTokens: 60,
          cachedInputTokens: 0,
          outputTokens: 10,
        },
      ]);

      const result = await runHarness(db, provider, {
        agent: "test_zod",
        projectId: project.id,
        trigger: "manual",
        model: "gemini-3.5-flash",
        promptVersion: "v1",
        system: "Test",
        initialUserMessage: "Lookup 3.",
        tools: [
          defineTool({
            name: "lookup",
            description: "Lookup",
            access: "read",
            schema: z.strictObject({ count: z.number().int().min(1) }),
            async execute(_ctx, { count }) {
              return { ok: true, output: { count } };
            },
          }),
        ],
        now: NOW,
      });

      expect(result.status).toBe("completed");
      expect(result.text).toBe("Got 3 items.");
      expect(requests[1].messages[2]).toMatchObject({
        role: "tool",
        results: [{ id: "c1", name: "lookup", error: expect.stringContaining("Invalid arguments") }],
      });
    }));

  it("stops on repeated identical tool calls via semantic loop breaker", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const { provider } = scriptProvider([
        {
          text: "",
          toolCalls: [{ id: "c1", name: "ping", args: { target: "a" } }],
          inputTokens: 20,
          cachedInputTokens: 0,
          outputTokens: 5,
        },
        {
          text: "",
          toolCalls: [{ id: "c2", name: "ping", args: { target: "a" } }],
          inputTokens: 20,
          cachedInputTokens: 0,
          outputTokens: 5,
        },
        {
          text: "",
          toolCalls: [{ id: "c3", name: "ping", args: { target: "a" } }],
          inputTokens: 20,
          cachedInputTokens: 0,
          outputTokens: 5,
        },
      ]);

      const result = await runHarness(db, provider, {
        agent: "test_loop",
        projectId: project.id,
        trigger: "manual",
        model: "gemini-3.5-flash",
        promptVersion: "v1",
        system: "Test",
        initialUserMessage: "Loop",
        maxRepeatToolCalls: 2,
        tools: [
          defineTool({
            name: "ping",
            description: "Ping",
            access: "read",
            schema: z.strictObject({ target: z.string() }),
            async execute() {
              return { ok: true, output: { pong: true } };
            },
          }),
        ],
        now: NOW,
      });

      expect(result.status).toBe("stopped_loop");
      expect(result.reason).toContain("Repeated identical tool call");
    }));

  it("stops with stopped_max_steps when step limit is exhausted", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const { provider } = scriptProvider([
        {
          text: "",
          toolCalls: [{ id: "c1", name: "step", args: { n: 1 } }],
          inputTokens: 20,
          cachedInputTokens: 0,
          outputTokens: 5,
        },
        {
          text: "",
          toolCalls: [{ id: "c2", name: "step", args: { n: 2 } }],
          inputTokens: 20,
          cachedInputTokens: 0,
          outputTokens: 5,
        },
      ]);

      const result = await runHarness(db, provider, {
        agent: "test_max_steps",
        projectId: project.id,
        trigger: "manual",
        model: "gemini-3.5-flash",
        promptVersion: "v1",
        system: "Test",
        initialUserMessage: "Step",
        maxSteps: 2,
        tools: [
          defineTool({
            name: "step",
            description: "Step",
            access: "read",
            schema: z.strictObject({ n: z.number() }),
            async execute(_ctx, { n }) {
              return { ok: true, output: { n } };
            },
          }),
        ],
        now: NOW,
      });

      expect(result.status).toBe("stopped_max_steps");
      expect(result.stepsUsed).toBe(2);
    }));

  it("aborts before calling the model when a project is marked hands-off", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const { project } = await addManagedProject(db);
      await setHandsOff(db, admin, project.id, { handsOff: true });

      const { provider, requests } = scriptProvider([]);
      const result = await runHarness(db, provider, {
        agent: "test_handsoff",
        projectId: project.id,
        trigger: "manual",
        model: "gemini-3.5-flash",
        promptVersion: "v1",
        system: "Test",
        initialUserMessage: "Hi",
        hooks: policyHooks(db, { now: NOW }),
        tools: [],
        now: NOW,
      });

      expect(result.status).toBe("stopped_budget");
      expect(result.reason).toContain("hands-off");
      expect(requests).toHaveLength(0);
    }));

  it("trips the guardedProvider circuit breaker on consecutive generateTurn failures", async () => {
    let breaker = freshBreaker();
    const failing: AiProvider = {
      async generate() {
        throw new AiError("unused");
      },
      async generateTurn() {
        throw new AiError("Gemini down");
      },
    };
    const guarded = guardedProvider(failing, {
      paused: () => isPaused(breaker, NOW.getTime()),
      onAnswer: (ok) => {
        breaker = afterAnswer(breaker, ok, NOW.getTime());
      },
    });

    for (let i = 0; i < 5; i++) {
      await expect(
        guarded.generateTurn!({ model: "m", system: "s", messages: [{ role: "user", text: "hi" }] }),
      ).rejects.toThrow("Gemini down");
    }
    await expect(
      guarded.generateTurn!({ model: "m", system: "s", messages: [{ role: "user", text: "hi" }] }),
    ).rejects.toThrow("paused");
  });
});
