// The daily digest: counted from the log, by day in the business time zone.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getAutopilot, logAiAction, setMaster } from "../src/server/ai/autopilot";
import { buildDigest, formatDigest, shiftDay } from "../src/server/ai/digest";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// 2026-11-04 is a Wednesday. The business zone is UTC here.
const NOW = new Date("2026-11-04T15:00:00Z");
let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

describe("the day's digest", () => {
  it("counts what was done, what waits, what a safety check stopped and what failed, for that day only", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const log = (kind: string, decision: "executed" | "queued" | "dropped" | "failed", at: string, summary = `${kind} ${decision}`) =>
        logAiAction(db, { projectId: project.id, kind, mode: "auto", decision, summary, reason: decision === "executed" ? undefined : "a reason", now: new Date(at) });
      await log("email_reply", "executed", "2026-11-04T09:00:00Z");
      await log("email_reply", "executed", "2026-11-04T10:00:00Z");
      await log("email_reply", "dropped", "2026-11-04T11:00:00Z");
      await log("call_queue", "queued", "2026-11-04T12:00:00Z", "Held a call");
      await log("card_changes", "failed", "2026-11-04T13:00:00Z", "Could not add a card");
      // Another day, and a change of switches: neither belongs to today.
      await log("email_reply", "executed", "2026-11-03T23:59:00Z");
      await log("email_reply", "executed", "2026-11-05T00:00:00Z");
      await log("settings", "executed", "2026-11-04T08:00:00Z");

      const today = await buildDigest(db, { now: NOW });
      expect(today.date).toBe("2026-11-04");
      const rows = today.kinds.map((k) => [k.kind, k.done, k.waiting, k.stopped, k.failed]);
      expect(rows).toHaveLength(3);
      expect(rows).toEqual(expect.arrayContaining([["email_reply", 2, 0, 1, 0], ["card_changes", 0, 0, 0, 1], ["call_queue", 0, 1, 0, 0]]));
      // Only what a person should look at: waiting or failed, with the book and why.
      expect(today.attention.map((a) => a.summary).sort()).toEqual(["Could not add a card", "Held a call"]);
      expect(today.attention[0]).toMatchObject({ bookTitle: "Test Book", reason: "a reason" });

      const yesterday = await buildDigest(db, { now: NOW, day: shiftDay("2026-11-04", -1) });
      expect(yesterday.kinds.map((k) => [k.kind, k.done])).toEqual([["email_reply", 1]]);
      expect((await buildDigest(db, { now: NOW, day: "2026-10-01" })).kinds).toEqual([]);

      const text = formatDigest(today);
      expect(text).toContain("What the AI did on 2026-11-04");
      expect(text).toContain("2 done, 1 stopped by a safety check");
      expect(text).toContain("- Held a call (Test Book): a reason");
    }));

  it("says what waits right now, and is part of the autopilot data", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      await setMaster(db, admin, { enabled: true });
      const autopilot = await getAutopilot(db, {}, NOW);
      expect(autopilot.digest.today.date).toBe("2026-11-04");
      expect(autopilot.digest.yesterday.date).toBe("2026-11-03");
      // Switching a setting is not something the AI did.
      expect(autopilot.digest.today.kinds).toEqual([]);
      expect(autopilot.digest.today.waitingNow).toEqual({ suggestions: 0, heldCalls: 0 });
      expect(formatDigest(autopilot.digest.today)).toContain("Nothing.");
    }));
});
