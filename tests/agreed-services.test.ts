// What a client agreed to, and what follows it: cards, forms, June, emails and the agent.
import { and, eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { briefs, clients, handoffs, tasks, timelineEntries } from "../src/db/schema";
import { agreedLines, agreedPlatforms, agreedServices, leftOut, outsideAgreed, type Service } from "../src/lib/agreed-services";
import { PLAN_CATALOG } from "../src/lib/catalog";
import type { PublishingPlatform } from "../src/lib/intake";
import { getAgreedServices, readAgreed, saveAgreedServices } from "../src/server/agreed-services";
import { buildAgentContext } from "../src/server/agent/context";
import { standardFor } from "../src/server/ai/follow-ups";
import { buildCompactSnapshot } from "../src/server/ai/harness/snapshot";
import { suggestProductionCard } from "../src/server/ai/production-cards";
import { saveBrief } from "../src/server/briefs";
import { getCallPrep } from "../src/server/call-prep";
import { addPlan } from "../src/server/plans";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
type Db = Parameters<typeof addPlan>[0];
type Staff = Parameters<typeof addPlan>[1];

const cardsOf = (db: Db, projectId: string) =>
  db.select().from(tasks).where(and(eq(tasks.projectId, projectId), isNotNull(tasks.clientType)));

/** Saves the list as it is, but for what is given. */
async function change(
  db: Db,
  by: Staff,
  projectId: string,
  to: { services?: Service[]; platforms?: PublishingPlatform[]; items?: string[]; startedCards?: Record<string, "cancel" | "finish"> },
) {
  const now = await getAgreedServices(db, by, projectId);
  return saveAgreedServices(db, by, projectId, {
    services: agreedServices(now).map((s) => s.key),
    platforms: agreedPlatforms(now).map((p) => p.key),
    items: now.items.filter((i) => i.agreed).map((i) => i.text),
    reason: "The client said so on the call",
    version: now.version,
    ...to,
  });
}

async function nationwide(db: Db) {
  const { pm, project } = await addManagedProject(db);
  await addPlan(db, pm, project.id, { planCode: "publishing_nationwide" });
  return { pm, id: project.id };
}

describe("the list", () => {
  it("is everything the plan has until someone changes it", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      const { plans, list } = await readAgreed(db, id);
      expect(agreedServices(list).map((s) => s.key)).toEqual(["editorial_review", "proofreading", "cover", "formatting", "publishing"]);
      expect(agreedPlatforms(list)).toHaveLength(5);
      expect(leftOut(list)).toEqual([]);
      expect(agreedLines(plans, list).map((l) => l.text)).toEqual([...PLAN_CATALOG.publishing_nationwide.inclusions]);
      const same = await change(db, pm, id, {});
      expect(same.lastChange).toBeNull();
    }));

  it("counts a promise from an accepted handoff once, whether or not the plan has it", () =>
    rolledBack(async (db) => {
      const { id } = await nationwide(db);
      await db.insert(handoffs).values({
        projectId: id,
        status: "confirmed",
        deliverablesPromised: ["publication on 5 platforms", "A bookmark design"],
      });
      const { list } = await readAgreed(db, id);
      expect(list.items.filter((i) => i.source === "sale").map((i) => i.text)).toEqual(["A bookmark design"]);
    }));

  it("is changed only by the project's PM or an admin, with a reason, and never over someone else's change", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      const other = await addStaff(db, "project_manager_sales");
      await expect(change(db, other, id, { services: ["cover"] })).rejects.toThrow("Only the project’s PM");
      const before = await getAgreedServices(db, pm, id);
      const save = (reason: string) =>
        saveAgreedServices(db, pm, id, { services: ["cover"], platforms: [], items: [], reason, version: before.version });
      await expect(save(" ")).rejects.toThrow("Say why it changed");
      await save("Cover only");
      await expect(save("Again")).rejects.toThrow("changed while you had this open");
      const [entry] = await db
        .select()
        .from(timelineEntries)
        .where(and(eq(timelineEntries.projectId, id), eq(timelineEntries.recordedByStaffId, pm.id), isNotNull(timelineEntries.summary)))
        .then((rows) => rows.filter((r) => r.summary.startsWith("Agreed services changed.")));
      expect(entry.summary).toContain("Proofreading");
      expect(entry.summary).toContain("Reason: Cover only");
    }));

  it("agrees what a later purchase brings, even if it was left out before", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      await change(db, pm, id, { services: ["cover", "publishing"], platforms: ["kobo"] });
      await addPlan(db, pm, id, { planCode: "ghostwriting_amazon" });
      const { list } = await readAgreed(db, id);
      expect(agreedServices(list).map((s) => s.key)).toContain("proofreading");
      expect(agreedPlatforms(list).map((p) => p.key).sort()).toEqual(["amazon_kdp", "kobo"]);
    }));
});

describe("cards and forms", () => {
  it("leaves two cards for a cover and publishing, and stops asking for the other form", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      for (const type of ["editing_proofreading", "formatting_publishing", "cover_design"]) {
        await saveBrief(db, pm, id, type, { status: "sent" });
      }
      await change(db, pm, id, { services: ["cover", "publishing"] });
      const open = (await cardsOf(db, id)).filter((c) => c.stage !== "cancelled");
      expect(open.map((c) => c.clientType).sort()).toEqual(["cover", "publishing"]);
      const forms = new Map((await db.select().from(briefs).where(eq(briefs.projectId, id))).map((b) => [b.type, b.status]));
      expect(forms.get("editing_proofreading")).toBe("not_needed");
      expect(forms.get("formatting_publishing")).toBe("sent");

      // Agreed after all: the same card and form come back.
      await change(db, pm, id, { services: ["proofreading", "cover", "publishing"] });
      const proofs = (await cardsOf(db, id)).filter((c) => c.clientType === "proofreading");
      expect(proofs.map((c) => c.stage)).toEqual(["onboarded"]);
      const [form] = await db.select().from(briefs).where(and(eq(briefs.projectId, id), eq(briefs.type, "editing_proofreading")));
      expect(form.status).toBe("sent");
    }));

  it("asks what to do with work that has started, and deletes nothing", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      const find = async (type: string) => (await cardsOf(db, id)).find((c) => c.clientType === type)!;
      const [cover, proofs] = [await find("cover"), await find("proofreading")];
      await updateTask(db, pm, cover.id, { stage: "in_progress" });
      await updateTask(db, pm, proofs.id, { stage: "in_progress" });
      const services: Service[] = ["editorial_review", "formatting", "publishing"];
      await expect(change(db, pm, id, { services })).rejects.toThrow("Work has started on");
      expect((await find("cover")).stage).toBe("in_progress");
      await change(db, pm, id, { services, startedCards: { [cover.id]: "finish", [proofs.id]: "cancel" } });
      expect((await find("cover")).stage).toBe("in_progress");
      expect((await find("proofreading")).stage).toBe("cancelled");
      expect(await cardsOf(db, id)).toHaveLength(5);
    }));

  it("makes a card for a service no plan has, and leaves finished work alone", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      const [cover] = (await cardsOf(db, id)).filter((c) => c.clientType === "cover");
      await db.update(tasks).set({ stage: "completed" }).where(eq(tasks.id, cover.id));
      await change(db, pm, id, { services: ["editorial_review", "proofreading", "formatting", "publishing", "illustrations"] });
      const all = await cardsOf(db, id);
      expect(all.find((c) => c.clientType === "illustrations")?.stage).toBe("onboarded");
      expect(all.find((c) => c.clientType === "cover")?.stage).toBe("completed");
    }));
});

describe("what is said", () => {
  it("names only the platforms and services agreed", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      await change(db, pm, id, {
        services: ["proofreading", "cover", "publishing"],
        platforms: ["amazon_kdp", "kobo", "ingramspark"],
      });
      const { context } = await buildAgentContext(db, id);
      expect(context.book.platforms).toEqual(["Amazon KDP", "Kobo", "IngramSpark"]);
      expect(context.services.agreed).toEqual(["Proofreading", "Cover design", "Publishing"]);
      expect(context.services.notAgreed).toContain("Publishing on Walmart");
      const { packageLines } = await getCallPrep(db, pm, id);
      expect(packageLines).toContain("Publication on 3 platforms: Amazon KDP, Kobo, IngramSpark");
      expect(packageLines).not.toContain("Professional editing");
      expect(packageLines).not.toContain("Publication on 5 platforms");
      expect(packageLines).toContain("Premium ISBN and barcode");

      await db.update(clients).set({ email: "ada@example.com" });
      const email = await standardFor(
        db,
        { projectId: id, kind: "plan_summary" } as Parameters<typeof standardFor>[1],
        {} as Parameters<typeof standardFor>[2],
        {},
      );
      expect(email!.text).toContain("Publishing on: Amazon KDP, Kobo, IngramSpark");
      expect(email!.text).not.toMatch(/Walmart|Professional editing|5 platforms/);
    }));

  it("names a service whose plan line covers two when only one is agreed", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await addPlan(db, pm, project.id, { planCode: "marketing_starter" });
      await change(db, pm, project.id, { services: ["proofreading", "cover"], platforms: [] });
      const { plans, list } = await readAgreed(db, project.id);
      const said = agreedLines(plans, list).map((l) => l.text);
      expect(said).not.toContain("Editing and proofreading");
      expect(said).toContain("Proofreading");
    }));

  it("tells the agent, and refuses it a card for work that is not agreed", () =>
    rolledBack(async (db) => {
      const { pm, id } = await nationwide(db);
      await change(db, pm, id, { services: ["cover", "publishing"] });
      const built = await buildCompactSnapshot(db, id);
      expect(built!.snapshot.agreed).toMatchObject({ services: ["Cover design", "Publishing"] });
      const suggest = (title: string) =>
        suggestProductionCard(db, {
          projectId: id, title, description: "What they asked for.", department: "editing",
          dueDate: null, priority: "medium", reason: "Asked for", evidence: ["Email"], now: new Date(),
        });
      expect(await suggest("Proofread the manuscript")).toMatchObject({ ok: false, error: expect.stringContaining("not among the services agreed") });
      const { list } = await readAgreed(db, id);
      expect(outsideAgreed(list, "3-page author website")).toBeNull();
      expect(outsideAgreed(list, "Cover design for the paperback")).toBeNull();
    }));
});
