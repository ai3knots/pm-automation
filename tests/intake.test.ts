// Book details, client briefs, purchased plans and the sales handoff.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { BRIEF_FIELDS, BRIEF_SECTIONS } from "../src/lib/brief-fields";
import { nextBriefStep } from "../src/lib/brief-progress";
import { PLAN_CATALOG, PLAN_CODES } from "../src/lib/catalog";
import { HANDOFF_FIELDS } from "../src/lib/handoff";
import { BRIEF_TYPES } from "../src/lib/intake";
import { getBookDetails, saveBookDetails } from "../src/server/book-details";
import { BRIEF_ANSWERS } from "../src/server/brief-schemas";
import { listBriefs, saveBrief } from "../src/server/briefs";
import { updateClient } from "../src/server/clients";
import { confirmHandoff, getHandoff, saveHandoff } from "../src/server/handoff";
import { addMonths, addPlan, updatePlan } from "../src/server/plans";
import { updateProject } from "../src/server/projects";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { addProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const history = async (db: Db, projectId: string) =>
  JSON.stringify(await listTimeline(db, projectId));

describe("sensitive data", () => {
  it("has no column for logins, birth dates or home addresses", () =>
    rolledBack(async (db) => {
      const { rows } = await db.execute<{ name: string }>(
        `select table_name || '.' || column_name as name from information_schema.columns
         where table_schema = 'public'
           and column_name ~* 'passw|birth|dob|home_addr|address_line|postal|credential'`,
      );
      // The only password stored is the hash of a staff member's own sign-in.
      expect(rows.map((r) => r.name)).toEqual(["accounts.password"]);
    }));

  it.each(["password", "publishingAccountEmail", "dateOfBirth", "addressLine1", "postalCode"])(
    "refuses %s in a brief, without echoing its value",
    (key) =>
      rolledBack(async (db) => {
        const { pm, project } = await addProject(db);
        const attempt = saveBrief(db, pm, project.id, "formatting_publishing", {
          answers: { title: "T", [key]: "SENSITIVE-VALUE" },
        });
        const error = await attempt.then(
          () => null,
          (e: Error) => e,
        );
        expect(error?.message).toMatch(/Unrecognized key/);
        expect(error?.message).not.toContain("SENSITIVE-VALUE");
        expect(await listBriefs(db, project.id)).toEqual([]);
      }),
  );
});

describe("brief screens", () => {
  it.each(BRIEF_TYPES)("ask exactly the questions the %s rules accept", (type) => {
    expect(BRIEF_FIELDS[type].map((f) => f.key).sort()).toEqual(
      Object.keys(BRIEF_ANSWERS[type].shape).sort(),
    );
  });

  it.each(BRIEF_TYPES)("put every %s question in exactly one section", (type) => {
    expect(BRIEF_SECTIONS[type].flatMap((s) => s.keys).sort()).toEqual(
      BRIEF_FIELDS[type].map((f) => f.key).sort(),
    );
  });

  it("suggest accepting a returned brief only when the rules would allow it", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const save = (values: object) => saveBrief(db, pm, project.id, "illustration", values);
      expect(nextBriefStep("illustration", undefined)).toBeNull();
      const returned = await save({ status: "submitted", answers: { title: "T" } });
      expect(nextBriefStep("illustration", returned)).toMatchObject({ kind: "answers" });
      await expect(save({ status: "accepted" })).rejects.toThrow(/Missing/);

      const complete = await save({
        answers: {
          contactEmail: "a@example.com",
          title: "T",
          authorName: "A",
          sizes: ["8x8"],
          concept: "C",
          styleCategory: "Watercolour",
        },
      });
      expect(nextBriefStep("illustration", complete)).toMatchObject({ status: "accepted" });
      expect(await save({ status: "accepted" })).toMatchObject({ status: "accepted" });
    }));
});

describe("briefs", () => {
  it("keeps client answers off the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent" });
      await saveBrief(db, pm, project.id, "cover_design", {
        status: "submitted",
        answers: { concept: "ANSWER-TEXT" },
      });
      const [brief] = await listBriefs(db, project.id);
      expect(brief).toMatchObject({ status: "submitted", answers: { concept: "ANSWER-TEXT" } });
      expect(brief.sentOn).not.toBeNull();
      expect(brief.submittedOn).not.toBeNull();
      const timeline = await history(db, project.id);
      expect(timeline).toContain("status changed from Sent to Submitted; submitted date updated");
      expect(timeline).not.toContain("ANSWER-TEXT");
    }));

  it("can be accepted only with the form's required answers", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const save = (values: object) => saveBrief(db, pm, project.id, "illustration", values);
      await expect(save({ status: "accepted" })).rejects.toThrow(/Missing: Email address/);
      const answers = {
        contactEmail: "a@example.com",
        title: "T",
        authorName: "A",
        sizes: ["8x8"],
        concept: "C",
        styleCategory: "Watercolour",
      };
      expect(await save({ status: "accepted", answers })).toMatchObject({ status: "accepted" });
    }));

  it("offers only the choices on each form", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const save = (type: string, answers: object) =>
        saveBrief(db, pm, project.id, type, { answers });
      await expect(save("illustration", { sizes: ["7x10"] })).rejects.toThrow();
      await expect(save("cover_design", { category: "childrens" })).rejects.toThrow();
      await expect(save("cover_design", { trimSizes: ["7x10"] })).resolves.toBeTruthy();
      await expect(save("nonsense", {})).rejects.toThrow(/Unknown brief/);
    }));
});

describe("book details", () => {
  it("stores choices as lists and records only which fields changed", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await saveBookDetails(db, pm, project.id, {
        subtitle: "SUBTITLE-TEXT",
        category: "childrens",
        formats: ["ebook", "hardcover"],
        platforms: ["amazon_kdp", "kobo"],
        trimSizes: ["8.25x11"],
        keywords: ["one", "two"],
        ebookPriceCents: 499,
      });
      expect(await getBookDetails(db, project.id)).toMatchObject({
        formats: ["ebook", "hardcover"],
        platforms: ["amazon_kdp", "kobo"],
        trimSizes: ["8.25x11"],
        keywords: ["one", "two"],
      });
      const timeline = await history(db, project.id);
      expect(timeline).toContain("Book details updated: subtitle, category");
      expect(timeline).not.toContain("SUBTITLE-TEXT");
      const count = (await listTimeline(db, project.id)).length;
      await saveBookDetails(db, pm, project.id, { formats: ["ebook", "hardcover"] });
      expect(await listTimeline(db, project.id)).toHaveLength(count);
    }));
});

describe("plan catalog", () => {
  const plans = Object.values(PLAN_CATALOG);

  it("holds the seven plans with their list prices", () => {
    expect(Object.keys(PLAN_CATALOG).sort()).toEqual([...PLAN_CODES].sort());
    expect(plans.map((p) => [p.code, p.listPrice.minCents / 100, p.listPrice.maxCents / 100])).toEqual(
      [
        ["publishing_global", 1799, 1799],
        ["publishing_nationwide", 999, 999],
        ["publishing_kickstarter", 699, 699],
        ["ghostwriting_amazon", 1099, 1099],
        ["marketing_gold_12m", 6000, 8000],
        ["marketing_silver_6m", 4000, 6000],
        ["marketing_starter", 1499, 1999],
      ],
    );
  });

  it("gives publishing and ghostwriting unlimited revisions, and states none for marketing", () => {
    for (const plan of plans) {
      expect(plan.revisionPolicy).toBe(plan.category === "marketing" ? null : "unlimited");
    }
  });

  it("carries no guarantee or media claim in anything a client might hear", () => {
    const clientFacing = plans.map(({ name, description, inclusions }) => ({
      name,
      description,
      inclusions,
    }));
    expect(JSON.stringify(clientFacing)).not.toMatch(/guarantee|best ?seller tag|fox|ny times/i);
  });
});

describe("purchased plans", () => {
  it("copies the terms, keeps the agreed price separate and tracks the briefs", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const bought = await addPlan(db, pm, project.id, { planCode: "publishing_global" });
      expect(bought).toMatchObject({
        listPriceMinCents: 179900,
        agreedPriceCents: null,
        revisionPolicy: "unlimited",
        status: "active",
      });
      expect((await listBriefs(db, project.id)).map((b) => [b.type, b.status])).toEqual([
        ["editing_proofreading", "not_sent"],
        ["formatting_publishing", "not_sent"],
        ["cover_design", "not_sent"],
      ]);
      await updatePlan(db, pm, bought.id, { agreedPriceCents: 150000 });
      expect(await history(db, project.id)).toContain(
        "Global Publishing Plan: Agreed price changed from not confirmed to $1,500.00",
      );
    }));

  it("dates a time-limited bundle", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const silver = await addPlan(db, pm, project.id, {
        planCode: "marketing_silver_6m",
        startsOn: "2026-08-31",
      });
      expect(silver.endsOn).toBe("2027-02-28");
      await expect(updatePlan(db, pm, silver.id, { endsOn: "2026-01-01" })).rejects.toThrow(
        /before the start/,
      );
    }));

  it("adds months without overflowing short months", () => {
    expect(addMonths("2027-08-31", 6)).toBe("2028-02-29");
    expect(addMonths("2026-12-02", 12)).toBe("2027-12-02");
  });

  it("includes publishing at no charge only where the bundle allows it", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const gold = await addPlan(db, pm, project.id, {
        planCode: "marketing_gold_12m",
        agreedPriceCents: 650000,
      });
      const include = (planCode: string, extra: object = {}) =>
        addPlan(db, pm, project.id, { planCode, includedWithId: gold.id, ...extra });
      await expect(include("publishing_kickstarter")).rejects.toThrow(/does not include/);
      await expect(include("publishing_global", { agreedPriceCents: 100 })).rejects.toThrow(
        /no charge/,
      );
      const included = await include("publishing_global");
      expect(included.agreedPriceCents).toBe(0);
      const cancel = (id: string) => updatePlan(db, pm, id, { status: "cancelled" });
      await expect(cancel(gold.id)).rejects.toThrow(/First cancel/);
      await cancel(included.id);
      await expect(cancel(gold.id)).resolves.toMatchObject({ status: "cancelled" });
    }));
});

describe("the package", () => {
  it("comes from purchases when there are any, and from hand entry otherwise", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await updateProject(db, pm, project.id, { package: "Old deal", platforms: "KDP" });
      const status = () => getProjectStatus(db, project.id);
      expect(await status()).toMatchObject({ plans: [], project: { package: "Old deal" } });

      const bought = await addPlan(db, pm, project.id, {
        planCode: "publishing_global",
        agreedPriceCents: 150000,
      });
      const withPlan = await status();
      expect(withPlan.project).toMatchObject({ package: null, platforms: null });
      expect(withPlan.plans).toMatchObject([
        { name: "Global Publishing Plan", revisionPolicy: "unlimited", platformCount: 10 },
      ]);
      expect(withPlan.plans[0].platforms).toContain("apple_books");
      expect(JSON.stringify(withPlan.plans)).not.toMatch(/price|150000|planCode/i);

      await updatePlan(db, pm, bought.id, { status: "cancelled" });
      expect(await status()).toMatchObject({ plans: [], project: { package: "Old deal" } });
    }));

  it("cannot reactivate an included plan while the bundle is cancelled", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const bundle = await addPlan(db, pm, project.id, { planCode: "marketing_silver_6m" });
      const included = await addPlan(db, pm, project.id, {
        planCode: "publishing_kickstarter",
        includedWithId: bundle.id,
      });
      const setStatus = (id: string, status: string) => updatePlan(db, pm, id, { status });
      await setStatus(included.id, "cancelled");
      await setStatus(bundle.id, "cancelled");
      await expect(setStatus(included.id, "active")).rejects.toThrow(/First reactivate/);
    }));
});

describe("sales handoff", () => {
  it("maps exactly the eleven SOP fields", () => {
    expect(HANDOFF_FIELDS.map((f) => f.label)).toEqual([
      "Client Name",
      "Book Title",
      "Genre",
      "Package Purchased",
      "Manuscript Status",
      "Cover Form / Questionnaire",
      "Client Expectations",
      "Promises Made During Sale",
      "Preferred Communication Method",
      "Welcome Call Time",
      "Potential Future Requirements",
    ]);
  });

  it("can be confirmed only when all eleven are answered, and reopens on change", () =>
    rolledBack(async (db) => {
      const { pm, client, project } = await addProject(db);
      expect((await getHandoff(db, project.id)).missing).toHaveLength(9);
      await expect(confirmHandoff(db, pm, project.id)).rejects.toThrow(/Missing: Genre/);

      await updateProject(db, pm, project.id, { genre: "Fantasy" });
      await updateClient(db, client.id, { preferredChannel: "Email" });
      await addPlan(db, pm, project.id, { planCode: "publishing_nationwide" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent" });
      await saveHandoff(db, pm, project.id, {
        manuscriptStatus: "complete_unedited",
        manuscriptWordCount: 48000,
        clientExpectations: "Out before March",
        promises: [],
        welcomeCallAt: "2026-12-03T18:00:00-06:00",
      });
      // Not asked is different from none.
      expect((await getHandoff(db, project.id)).missing).toEqual([
        "Potential Future Requirements",
      ]);
      await saveHandoff(db, pm, project.id, { futureRequirements: ["A second book"] });
      expect(await confirmHandoff(db, pm, project.id)).toMatchObject({
        status: "confirmed",
        confirmedBy: pm.name,
        missing: [],
      });

      const changed = await saveHandoff(db, pm, project.id, { promises: ["Concept in 7 days"] });
      expect(changed).toMatchObject({ status: "draft", confirmedBy: null });
      expect(await history(db, project.id)).toContain(
        "Handoff: Promises made changed from None to Concept in 7 days. It needs confirming again",
      );
    }));

  it("counts a plan that is active or completed as purchased, not a cancelled one", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const plan = await addPlan(db, pm, project.id, { planCode: "publishing_nationwide" });
      const purchased = async () =>
        (await getHandoff(db, project.id)).fields.find((f) => f.key === "packagePurchased")!.value;

      await updatePlan(db, pm, plan.id, { status: "completed" });
      expect(await purchased()).toBe(plan.name);
      await updatePlan(db, pm, plan.id, { status: "cancelled" });
      expect(await purchased()).toBeNull();
    }));

  it("stays out of project status, as do prices and brief answers", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await addPlan(db, pm, project.id, {
        planCode: "marketing_starter",
        agreedPriceCents: 123456,
      });
      await saveHandoff(db, pm, project.id, { promises: ["PRIVATE-PROMISE"] });
      await saveBrief(db, pm, project.id, "cover_design", { answers: { concept: "PRIVATE" } });
      const status = JSON.stringify(await getProjectStatus(db, project.id));
      expect(status).not.toMatch(/PRIVATE|123456|1,234/);
    }));
});
