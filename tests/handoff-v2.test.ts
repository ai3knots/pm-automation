// The sales handoff: which forms sales sent, what accepting does, who may decide, and what stays private.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  briefs,
  discoveryNotes,
  handoffs,
  notifications,
  projects,
  tasks,
  timelineEntries,
} from "../src/db/schema";
import { type CheckInput, handoffChecks } from "../src/lib/handoff-checks";
import { createBrand } from "../src/server/brands";
import { createDeal } from "../src/server/deals";
import { saveBrief } from "../src/server/briefs";
import { confirmHandoff, getHandoff, returnHandoff, saveHandoff, submitHandoff } from "../src/server/handoff";
import { createLead } from "../src/server/leads";
import { provisionProjectFromDeal } from "../src/server/provisioning";
import { listProjectTasks } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const COMPLETE = {
  manuscriptStatus: "complete_unedited",
  forms: {
    cover_design: "sent",
    editing_proofreading: "not_sent",
    formatting_publishing: "not_sent",
    illustration: "not_sent",
  },
  targetDate: "2031-06-01",
  dateFlexibility: "fixed",
  deliverablesPromised: [],
  revisionTerms: "plan_default",
  paymentStatus: "paid_in_full",
  riskFlags: [],
} as const;

/** Complete, but with a risk flag, so a person has to decide. A clean one is accepted by itself. */
const NEEDS_A_PERSON = { ...COMPLETE, riskFlags: ["price_sensitive"] } as const;

async function readyProject(db: Parameters<Parameters<typeof rolledBack>[0]>[0]) {
  const made = await addManagedProject(db, "Salt Road Home");
  // Everything the checklist takes from elsewhere.
  const { updateProject } = await import("../src/server/projects");
  const { updateLead } = await import("../src/server/leads");
  const { addPlan } = await import("../src/server/plans");
  await updateProject(db, made.pm, made.project.id, { genre: "Memoir" });
  await updateLead(db, made.pm, made.client.id, { preferredChannel: "Email" });
  await addPlan(db, made.pm, made.project.id, { planCode: "publishing_nationwide" });
  return made;
}

describe("which forms sales sent", () => {
  it("sets each brief from what sales said, and never moves one backwards", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      const status = async (type: string) =>
        (await db.select().from(briefs).where(and(eq(briefs.projectId, project.id), eq(briefs.type, type as never))))[0]?.status;

      await saveHandoff(db, pm, project.id, { forms: { cover_design: "sent", illustration: "not_sent" } });
      expect(await status("cover_design")).toBe("sent");
      expect(await status("illustration")).toBe("not_needed");
      expect(await status("editing_proofreading")).toBeUndefined();

      // The client sends it back; sales' earlier word does not undo that.
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted" });
      await saveHandoff(db, pm, project.id, { forms: { cover_design: "sent" } });
      expect(await status("cover_design")).toBe("submitted");
      await saveHandoff(db, pm, project.id, { forms: { cover_design: "not_sent" } });
      expect(await status("cover_design")).toBe("submitted");

      await saveHandoff(db, pm, project.id, { forms: { editing_proofreading: "received" } });
      expect(await status("editing_proofreading")).toBe("submitted");
      expect((await getHandoff(db, project.id)).forms).toEqual({
        cover_design: "received",
        editing_proofreading: "received",
        formatting_publishing: null,
        illustration: "not_sent",
      });
    }));

  it("shows a card waiting for its form, and never blocks it", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      await saveHandoff(db, pm, project.id, { forms: { cover_design: "sent", editing_proofreading: "not_sent" } });
      const cards = await listProjectTasks(db, pm, project.id);
      const cover = cards.find((c) => c.client?.type === "cover")!;
      const editing = cards.find((c) => c.client?.type === "editorial_review")!;
      expect(cover.formWait).toBe("Waiting for the cover form");
      expect(editing.formWait).toBeNull();
      const { updateTask } = await import("../src/server/tasks");
      expect(await updateTask(db, pm, cover.id, { stage: "in_progress" })).toMatchObject({ stage: "in_progress" });
    }));
});

describe("submitting, accepting and sending back", () => {
  it("is accepted only by the PM, AM or an admin, and only once complete", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      const outsider = await addStaff(db, "employee");
      await expect(confirmHandoff(db, outsider, project.id)).rejects.toMatchObject({ status: 403 });
      await expect(submitHandoff(db, pm, project.id)).rejects.toMatchObject({ status: 400 });
      await saveHandoff(db, pm, project.id, NEEDS_A_PERSON);
      await expect(returnHandoff(db, outsider, project.id, { reason: "Needs more" })).rejects.toMatchObject({ status: 403 });
      expect(await submitHandoff(db, pm, project.id)).toMatchObject({ status: "submitted", submittedBy: pm.name });
    }));

  it("tells the PM and AM when sales submits, and sales when it is accepted or sent back", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      const seller = await addStaff(db, "front_seller");
      const am = await addStaff(db, "am");
      await db.update(projects).set({ amId: am.id }).where(eq(projects.id, project.id));
      await saveHandoff(db, pm, project.id, NEEDS_A_PERSON);
      await submitHandoff(db, seller, project.id);
      const told = (await db.select().from(notifications)).filter((n) => n.entityId === project.id).map((n) => n.recipientId);
      expect(told.sort()).toEqual([pm.id, am.id].sort());

      expect(await returnHandoff(db, pm, project.id, { reason: "Which plan is the cover from?" })).toMatchObject({
        status: "returned",
        returnedReason: "Which plan is the cover from?",
      });
      expect((await db.select().from(notifications)).some((n) => n.recipientId === seller.id && /sent back/i.test(n.title))).toBe(true);
      // Sales resubmits, and the reason is cleared.
      expect(await submitHandoff(db, seller, project.id)).toMatchObject({ status: "submitted", returnedReason: null });
    }));

  it("writes the date, notes and cards where the team reads them, and reopens on an edit", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      await db.insert(tasks).values({
        projectId: project.id,
        title: "Review and confirm handoff: Salt Road Home",
        assigneeId: pm.id,
        priority: "high",
        estimatedHours: 0.5,
        createdById: pm.id,
      });
      await saveHandoff(db, pm, project.id, {
        ...COMPLETE,
        deliverablesPromised: ["A trailer video"],
        addons: [{ name: "Audiobook", interest: "hot" }],
        needsSignoff: true,
        signoffNote: "Offered a trailer video",
      });
      const accepted = await confirmHandoff(db, pm, project.id, { openItems: ["Confirm the pen name"] });
      expect(accepted).toMatchObject({ status: "confirmed", confirmedBy: pm.name, openItems: ["Confirm the pen name"] });

      const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
      expect(row).toMatchObject({ clientTargetDate: "2031-06-01", clientTargetReason: "Fixed date" });
      const notes = (await db.select().from(discoveryNotes).where(eq(discoveryNotes.projectId, project.id))).map((n) => n.text);
      expect(notes).toEqual(
        expect.arrayContaining([
          "Hot interest in Audiobook",
        ]),
      );
      const titles = (await db.select().from(tasks).where(eq(tasks.projectId, project.id))).map((t) => [t.title, t.stage]);
      expect(titles).toEqual(
        expect.arrayContaining([
          ["Review and confirm handoff: Salt Road Home", "completed"],
          ["Promised at sale: A trailer video", "todo"],
          ["PM sign-off before the client hears it: Salt Road Home", "todo"],
        ]),
      );

      // A second acceptance adds nothing.
      await saveHandoff(db, pm, project.id, { clientExpectations: "A calm process" });
      expect((await getHandoff(db, project.id)).status).toBe("draft");
      await confirmHandoff(db, pm, project.id);
      expect(await db.select().from(discoveryNotes).where(eq(discoveryNotes.projectId, project.id))).toHaveLength(notes.length);
    }));
});

describe("a clean handoff", () => {
  it("is accepted when it is submitted, and the PM and AM are told rather than asked", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      const seller = await addStaff(db, "front_seller");
      const am = await addStaff(db, "am");
      await db.update(projects).set({ amId: am.id }).where(eq(projects.id, project.id));
      await saveHandoff(db, seller, project.id, COMPLETE);
      const done = await submitHandoff(db, seller, project.id);
      expect(done).toMatchObject({ status: "confirmed", confirmedBy: null, missing: [] });
      expect(done.confirmedAt).not.toBeNull();
      // The date is written, as when a person accepts.
      const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
      expect(row).toMatchObject({ clientTargetDate: "2031-06-01", clientTargetReason: "Fixed date" });
      const told = (await db.select().from(notifications)).filter((n) => n.entityId === project.id);
      expect(told.map((n) => n.recipientId).sort()).toEqual([pm.id, am.id].sort());
      expect(told.every((n) => /accepted automatically/i.test(n.title))).toBe(true);
      const timeline = await db.select().from(timelineEntries).where(eq(timelineEntries.projectId, project.id));
      expect(timeline.map((t) => t.summary).join(" | ")).toContain("Handoff accepted automatically");
    }));

  it("is not accepted by itself when anything needs a decision", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      for (const [name, extra] of [
        ["a risk flag", { riskFlags: ["refund_talk"] }],
        ["a sign-off request", { needsSignoff: true, signoffNote: "Offered a free trailer" }],
        ["a promise beyond the plan", { deliverablesPromised: ["A trailer video"] }],
      ] as const) {
        const { project } = await readyProject(db);
        await saveHandoff(db, seller, project.id, { ...COMPLETE, ...extra });
        expect(await submitHandoff(db, seller, project.id), name).toMatchObject({ status: "submitted" });
      }
    }));

  it("counts no deadline as an answer, and sets no target date", () =>
    rolledBack(async (db) => {
      const seller = await addStaff(db, "front_seller");
      const { project } = await readyProject(db);
      await saveHandoff(db, seller, project.id, { ...COMPLETE, dateFlexibility: "none", targetDate: null });
      expect((await getHandoff(db, project.id)).missing).toEqual([]);
      expect(await submitHandoff(db, seller, project.id)).toMatchObject({ status: "confirmed" });
      const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
      expect(row.clientTargetDate).toBeNull();
    }));
});

describe("what stays private", () => {
  it("keeps risk answers out of the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      await saveHandoff(db, pm, project.id, {
        riskFlags: ["refund_talk"],
        needsSignoff: true,
        signoffNote: "PRIVATE-SIGNOFF",
      });
      const timeline = JSON.stringify(await db.select().from(timelineEntries).where(eq(timelineEntries.projectId, project.id)));
      expect(timeline).not.toMatch(/PRIVATE|refund_talk|Refund/);
      expect(timeline).toContain("Risk flags updated");
    }));

  it("refuses a password or an ID number in the free text", () =>
    rolledBack(async (db) => {
      const { pm, project } = await readyProject(db);
      await expect(saveHandoff(db, pm, project.id, { extrasGiven: "Her password is trapdoor99" })).rejects.toMatchObject({ status: 400 });
      await expect(saveHandoff(db, pm, project.id, { deliverablesPromised: ["Use SSN 123-45-6789"] })).rejects.toMatchObject({ status: 400 });
      expect((await db.select().from(handoffs).where(eq(handoffs.projectId, project.id)))[0]?.extrasGiven ?? null).toBeNull();
    }));
});

describe("warnings for the PM", () => {
  const base: CheckInput = {
    deliverables: [], planLines: ["Cover design"], revisionTerms: null, extrasGiven: null, needsSignoff: null,
    targetDate: null, dateFlexibility: null, paymentStatus: null, workMayStartUnpaid: null, workStarted: false,
    riskFlags: null, today: "2031-01-01",
  };

  it("says what is worth a second look, and nothing when all is well", () => {
    expect(handoffChecks({ ...base, deliverables: ["Cover design"] })).toEqual([]);
    const found = handoffChecks({
      ...base,
      deliverables: ["Cover design", "A trailer video"],
      revisionTerms: "unlimited_verbal",
      extrasGiven: "A free bookmark",
      paymentStatus: "deposit_balance_due",
      workMayStartUnpaid: false,
      workStarted: true,
      targetDate: "2031-01-15",
      dateFlexibility: "fixed",
      riskFlags: ["refund_talk"],
    });
    expect(found).toHaveLength(6);
    expect(found[0]).toContain("A trailer video");
  });

  it("is not told about a deal's sign-off once the PM is asked for it", () => {
    expect(handoffChecks({ ...base, revisionTerms: "unlimited_verbal", needsSignoff: true })).toEqual([]);
  });
});

describe("a handoff filled in when the deal is closed", () => {
  it("is saved with the project, and is accepted at once when it is complete and clean", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const pm = await addStaff(db, "pm");
      const brand = await createBrand(db, admin, { slug: `brand-${randomUUID().slice(0, 8)}`, name: "House" });
      const lead = await createLead(db, admin, { name: "Dana", email: `${randomUUID()}@example.com`, preferredChannel: "Email" });
      const deal = await createDeal(db, admin, {
        clientId: lead.id,
        brandId: brand.id,
        kind: "front_sale",
        title: "Deal",
        onboardingDraft: { bookTitle: "The Great Novel", genre: "Fiction", handoff: COMPLETE },
        items: [{ planCode: "publishing_kickstarter", unitPriceCents: 69_900, quantity: 1 }],
      });
      const provisioned = await provisionProjectFromDeal(db, admin, deal.id, { pmId: pm.id });
      const handoff = await getHandoff(db, provisioned.projectId);
      expect(handoff).toMatchObject({ status: "confirmed", confirmedBy: null, missing: [] });
      expect(handoff.forms.cover_design).toBe("sent");
      // Forms are tracked only when sales said so: none are assumed from the plan.
      expect((await db.select().from(briefs).where(eq(briefs.projectId, provisioned.projectId))).map((b) => b.type).sort()).toEqual([
        "cover_design",
        "editing_proofreading",
        "formatting_publishing",
        "illustration",
      ]);
    }));
});
