// The Calls page: what a person sees of every call, and moving one. Nothing is ever rung.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentSessions, clients, scheduledCalls, timelineEntries } from "../src/db/schema";
import { setFlowSwitch } from "../src/server/agent/settings";
import { gateCall } from "../src/server/ai/policy";
import { changeScheduledCall } from "../src/server/ai/autopilot";
import { getCallLine } from "../src/server/call-line";
import { getCalls } from "../src/server/calls";
import { scheduleCall } from "../src/server/scheduled-calls";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
// A Monday, inside call hours in UTC.
const NOW = new Date("2026-11-02T15:00:00Z");
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

describe("the Calls page", () => {
  it("shows live, coming and past calls, by June and by people, and why one will not ring", () =>
    rolledBack(async (db) => {
      const { pm, project, client } = await addManagedProject(db);
      await db.update(clients).set({ phone: "+12075550142" }).where(eq(clients.id, client.id));
      const session = { projectId: project.id, clientId: client.id, mode: "phone" as const, verification: "verified" as const, connected: true };
      await db.insert(agentSessions).values([
        { ...session, flow: "welcome_call", tokenHash: "a", createdAt: at(-5), endedAt: at(-4.8), endReason: "completed", expiresAt: at(-4) },
        { ...session, flow: "status_update", tokenHash: "b", createdAt: at(-0.1), expiresAt: at(1) },
      ]);
      const entry = { projectId: project.id, kind: "call" as const, recordedAt: NOW };
      const [first] = await db
        .insert(timelineEntries)
        .values({ ...entry, recordedByType: "ai", occurredAt: at(-3), summary: "Marcus Bell reported a call with the client. Old." })
        .returning();
      await db.insert(timelineEntries).values({
        ...entry,
        recordedByType: "ai",
        occurredAt: at(-2),
        summary: "Marcus Bell reported a call with the client. New.",
        correctsEntryId: first.id,
      });
      await scheduleCall(db, pm, project.id, { flow: "brief_gathering" }, { now: NOW, env: {} });

      const seen = await getCalls(db, pm, { now: NOW, env: {} });
      expect(seen.live).toMatchObject([{ flow: "status_update", canManage: true }]);
      expect(seen.upcoming).toMatchObject([{ flow: "brief_gathering", phone: "•••• 0142", approvedBy: pm.name, canManage: true }]);
      expect(seen.upcoming[0].blocker).toBe("There are no brief questions left to ask");
      expect(seen.log.map((c) => [c.by, c.who, c.minutes])).toEqual([
        ["team", "Marcus Bell", null],
        ["agent", null, 12],
      ]);
      expect(seen.log[0].summary).toContain("New.");
      expect(seen.books.map((b) => b.projectId)).toContain(project.id);
    }));

  it("lets the PM move a call, which approves it, and nobody outside the book", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const [held] = await db
        .insert(scheduledCalls)
        .values({ projectId: project.id, flow: "status_update", state: "held", earliestAt: at(-1), latestAt: at(1) })
        .returning();
      const move = { action: "move", earliestAt: at(24).toISOString(), latestAt: at(26).toISOString() };
      const outsider = await addStaff(db, "employee");
      await expect(changeScheduledCall(db, outsider, held.id, move, NOW)).rejects.toMatchObject({ status: 403 });
      await expect(
        changeScheduledCall(db, pm, held.id, { ...move, latestAt: at(23).toISOString() }, NOW),
      ).rejects.toMatchObject({ status: 400 });
      await changeScheduledCall(db, pm, held.id, move, NOW);
      const [after] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, held.id));
      expect(after).toMatchObject({ state: "queued", approvedById: pm.id, earliestAt: at(24), latestAt: at(26) });
    }));

  it("rings at once when asked to, out of hours and on the day of another call, in place of one waiting", () =>
    rolledBack(async (db) => {
      const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40) };
      const { pm, project, client } = await addManagedProject(db);
      await setFlowSwitch(db, await addStaff(db, "admin"), "status_update", { enabled: true });
      await db.update(clients).set({ phone: "+12075550142" }).where(eq(clients.id, client.id));
      // A Sunday, 03:00, with a call made two hours before.
      const night = new Date("2026-11-01T03:00:00Z");
      const before = new Date(night.getTime() - 2 * 3_600_000);
      await db.insert(scheduledCalls).values({
        projectId: project.id, flow: "welcome_call", state: "done", earliestAt: before, latestAt: night, placedAt: before,
      });
      const later = await scheduleCall(db, pm, project.id, { flow: "status_update" }, { now: before, env });

      const made = await scheduleCall(db, pm, project.id, { flow: "status_update", soon: true }, { now: night, env });
      expect(made).toMatchObject({ earliestAt: night.toISOString(), latestAt: "2026-11-01T03:30:00.000Z" });
      const read = async (id: string) => (await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, id)))[0];
      expect(await read(later.id)).toMatchObject({ state: "cancelled", reason: `Replaced by a call now, by ${pm.name}` });
      const call = await read(made.id);
      expect((await gateCall(db, call, { now: night, env })).verdict).toBe("place");
      // One merely scheduled still waits for the hours.
      expect((await gateCall(db, { ...call, reason: `Scheduled by ${pm.name}` }, { now: night, env })).verdict).toBe("wait");

      // Already ringing: a second is refused, with the reason.
      await db.update(scheduledCalls).set({ state: "placed", placedAt: night }).where(eq(scheduledCalls.id, made.id));
      await expect(
        scheduleCall(db, pm, project.id, { flow: "status_update", soon: true }, { now: night, env }),
      ).rejects.toMatchObject({ status: 409, message: "June cannot ring now. June is already on a call with this client" });
    }));

  it("says at once why a call cannot go now, and keeps nothing", () =>
    rolledBack(async (db) => {
      const env = { AGENTS_ENABLED: "true", AGENT_PLATFORM_SECRET: "s".repeat(40) };
      const { pm, project, client } = await addManagedProject(db);
      await setFlowSwitch(db, await addStaff(db, "admin"), "status_update", { enabled: true });
      await db.update(clients).set({ phone: "+12075550142", doNotCallAt: NOW, doNotCallById: pm.id }).where(eq(clients.id, client.id));
      await expect(
        scheduleCall(db, pm, project.id, { flow: "status_update", soon: true }, { now: NOW, env }),
      ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Do not call") });
      expect(await db.select().from(scheduledCalls).where(eq(scheduledCalls.projectId, project.id))).toHaveLength(0);
    }));

  it("says in plain words why calls cannot go out", async () => {
    expect((await getCallLine({})).problems).toEqual(["The voice agents are switched off on the server."]);
  });
});
