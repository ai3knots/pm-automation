// The AI's switches: nothing acts unless the server, the admin and the book all allow it.
import { describe, expect, it } from "vitest";

import { AUTOPILOT_KINDS } from "../src/lib/ai-autopilot";
import {
  autonomyFor,
  getAutopilot,
  listAiActions,
  logAiAction,
  setHandsOff,
  setMaster,
  setMode,
} from "../src/server/ai/autopilot";
import { analyseProject } from "../src/server/ai/analyse";
import { saveHandoff } from "../src/server/handoff";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const ON = { AI_ENABLED: "true", AI_AUTONOMY: "true" };

describe("what the AI may do on its own", () => {
  it("does nothing until the server, then the admin, allow it", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");

      // The server has the AI off: nothing at all.
      expect(await autonomyFor(db, "email_nudge", project.id, {})).toMatchObject({ mode: "off" });
      // The AI may read, but may not act: it can only suggest.
      expect(await autonomyFor(db, "email_nudge", project.id, { AI_ENABLED: "true" })).toMatchObject({
        mode: "suggest",
      });
      // The server allows it, but the admin has not switched it on.
      expect(await autonomyFor(db, "email_nudge", project.id, ON)).toMatchObject({
        mode: "suggest",
        why: expect.stringContaining("master switch"),
      });

      await setMaster(db, admin, { enabled: true });
      expect(await autonomyFor(db, "email_nudge", project.id, ON)).toEqual({ mode: "auto", why: null });
      // Turning it off again stops everything at once.
      await setMaster(db, admin, { enabled: false });
      expect((await autonomyFor(db, "email_nudge", project.id, ON)).mode).toBe("suggest");
    }));

  it("follows the mode chosen for each kind, and a book marked hands off is left alone", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await setMaster(db, admin, { enabled: true });

      await setMode(db, admin, "email_reply", { mode: "suggest" });
      await setMode(db, admin, "call_queue", { mode: "off" });
      expect((await autonomyFor(db, "email_reply", project.id, ON)).mode).toBe("suggest");
      expect((await autonomyFor(db, "call_queue", project.id, ON)).mode).toBe("off");
      expect((await autonomyFor(db, "assignment", project.id, ON)).mode).toBe("auto");

      await setHandsOff(db, admin, project.id, { handsOff: true });
      for (const kind of AUTOPILOT_KINDS) {
        expect(await autonomyFor(db, kind, project.id, ON)).toMatchObject({ mode: "off" });
      }
      await setHandsOff(db, admin, project.id, { handsOff: false });
      expect((await autonomyFor(db, "assignment", project.id, ON)).mode).toBe("auto");
    }));

  it("lets only an admin change a switch, and records each change", () =>
    rolledBack(async (db) => {
      const { project, pm } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");

      await expect(setMaster(db, pm, { enabled: true })).rejects.toMatchObject({ status: 403 });
      await expect(setMode(db, pm, "email_nudge", { mode: "off" })).rejects.toMatchObject({ status: 403 });
      await expect(setHandsOff(db, pm, project.id, { handsOff: true })).rejects.toMatchObject({ status: 403 });
      await expect(setMode(db, admin, "made_up", { mode: "off" })).rejects.toMatchObject({ status: 404 });
      await expect(setMode(db, admin, "email_nudge", { mode: "robot" })).rejects.toMatchObject({ status: 400 });

      await setMaster(db, admin, { enabled: true });
      await setMode(db, admin, "email_nudge", { mode: "suggest" });
      const recent = await listAiActions(db);
      // Both happen in one test transaction, so they share a timestamp and their order is not fixed.
      expect(recent.map((a) => a.summary)).toEqual(
        expect.arrayContaining([
          expect.stringContaining("set to suggest"),
          expect.stringContaining("master switch turned on"),
        ]),
      );
      expect(recent).toHaveLength(2);
    }));

  it("shows what it did and what it was stopped from doing", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      await logAiAction(db, {
        projectId: project.id,
        kind: "email_nudge",
        mode: "auto",
        decision: "queued",
        summary: "Reminder to return the cover form",
        reason: "The address is not on EMAIL_ALLOWLIST",
      });
      const view = await getAutopilot(db, ON);
      expect(view).toMatchObject({ serverEnabled: true, aiEnabled: true, master: false });
      expect(view.kinds).toHaveLength(AUTOPILOT_KINDS.length);
      expect(view.books.map((b) => b.projectId)).toContain(project.id);
      expect(view.recent[0]).toMatchObject({
        decision: "queued",
        reason: "The address is not on EMAIL_ALLOWLIST",
        bookTitle: "Test Book",
        undoable: false,
      });
    }));

  it("does not read a book marked hands off", () =>
    rolledBack(async (db) => {
      const { project, pm } = await addManagedProject(db);
      const admin = await addStaff(db, "admin");
      await saveHandoff(db, pm, project.id, { manuscriptNotes: "Half written" });
      await setHandsOff(db, admin, project.id, { handsOff: true });
      let asked = 0;
      const provider = {
        async generate() {
          asked += 1;
          return { text: "{}", inputTokens: 1, outputTokens: 1 };
        },
      };
      const config = { enabled: true, analysisModel: "m", fastModel: "f" };
      expect(await analyseProject(db, provider, config, project.id)).toEqual({
        status: "skipped",
        reason: "hands_off",
      });
      expect(asked).toBe(0);
    }));
});
