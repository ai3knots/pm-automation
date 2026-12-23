// The Calls page: what a person sees of every call, and moving one. Nothing is ever rung.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { agentSessions, clients, scheduledCalls, timelineEntries } from "../src/db/schema";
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
      await db.update(clients).set({ phone: "+12076002250" }).where(eq(clients.id, client.id));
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
      expect(seen.upcoming).toMatchObject([{ flow: "brief_gathering", phone: "•••• 2250", approvedBy: pm.name, canManage: true }]);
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

  it("schedules the soonest call in today's hours", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const made = await scheduleCall(db, pm, project.id, { flow: "status_update", soon: true }, { now: NOW, env: {} });
      expect(made).toMatchObject({ earliestAt: NOW.toISOString(), latestAt: "2026-11-02T18:00:00.000Z" });
    }));

  it("says in plain words why calls cannot go out", async () => {
    expect((await getCallLine({})).problems).toEqual(["The voice agents are switched off on the server."]);
  });
});
