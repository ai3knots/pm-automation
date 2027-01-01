// A call that drops as it connects is tried once more straight away, inside the same call
// hours, and never counts as a conversation.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentSessions, clients, scheduledCalls } from "../src/db/schema";
import { collectCalls, DROPPED_RETRY_SECONDS, type Dialer, placeDueCalls } from "../src/server/agent/dial";
import { setFlowSwitch } from "../src/server/agent/settings";
import { setMaster } from "../src/server/ai/autopilot";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const NOW = new Date("2026-11-02T15:00:00Z");
const NUMBER = "+12075550142";
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40) };

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

const dialer = (durationSecs: number): Dialer => ({
  problem: async () => null,
  place: async () => ({ conversationId: `conv_${Math.random().toString(36).slice(2, 10)}` }),
  hungUp: async () => true,
  analysis: async () => ({ transcript: [{ speaker: "agent" as const, text: "Hi, this is June." }], judgements: [], durationSecs }),
});

describe("a call that drops as it connects", () => {
  it("is tried once more in under a minute, and only once", () =>
    rolledBack(async (db) => {
      const { project, client } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await setMaster(db, admin, { enabled: true });
      await setFlowSwitch(db, admin, "status_update", { enabled: true });
      await db.update(clients).set({ phone: NUMBER, timeZone: "UTC" }).where(eq(clients.id, client.id));
      await db.insert(scheduledCalls).values({
        projectId: project.id,
        flow: "status_update",
        earliestAt: new Date(NOW.getTime() - 60_000),
        latestAt: new Date(NOW.getTime() + 3 * 3_600_000),
        createdAt: NOW,
      });
      await placeDueCalls(db, dialer(1), { now: NOW, env: ENV });
      const later = new Date(NOW.getTime() + 60_000);
      expect(await collectCalls(db, dialer(1), { now: later, env: ENV })).toEqual(["retrying a dropped call"]);
      const calls = await db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, project.id));
      const retry = calls.find((c) => c.attempt === 2)!;
      expect(retry.state).toBe("queued");
      expect(retry.earliestAt.getTime() - later.getTime()).toBe(DROPPED_RETRY_SECONDS * 1000);
      // It does ring, though the client was "called" a minute ago.
      const again = new Date(retry.earliestAt.getTime() + 1000);
      expect(await placeDueCalls(db, dialer(1), { now: again, env: ENV })).toEqual(["placed a call"]);
      const sessions = await db.select().from(agentSessions).where(eq(agentSessions.projectId, project.id));
      expect(sessions.every((s) => !s.connected)).toBe(true);
    }));
});
