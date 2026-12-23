// What a client said in their brief lands on the cards that depend on it, without the AI,
// and the AI's reading and change notes follow under the autopilot.
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { aiActions, briefs, comments, tasks } from "../src/db/schema";
import { briefRows, buildBriefBlock, diffRows, rowsRecord, withBriefBlock } from "../src/lib/card-brief";
import { plainText, textComment } from "../src/lib/comment-doc";
import { buildAgentContext } from "../src/server/agent/context";
import { setMaster, setMode } from "../src/server/ai/autopilot";
import { undoAiAction } from "../src/server/ai/actions";
import { readCardBriefs } from "../src/server/ai/card-briefs";
import { type AiProvider, aiConfig } from "../src/server/ai/provider";
import { saveBrief } from "../src/server/briefs";
import { refreshCardBrief } from "../src/server/card-brief";
import { addPlan } from "../src/server/plans";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true" };
const CONFIG = aiConfig({ GEMINI_API_KEY: "test", ...ENV });

const COVER = {
  title: "The Night Ledger of Port Marrow",
  authorName: "George Hale",
  concept: "A lighthouse at night over a harbour, dark teal and brass, no people on the cover.",
  styleCategory: "picture_based",
  keywords: ["maritime mystery", "harbour"],
  contactEmail: "george@example.com",
  isbnAnswer: "978-1-23456-789-7",
};

/** A model that answers with a fixture and remembers how often it was asked. */
function fake(reply: Record<string, unknown> = {}) {
  const asked: string[] = [];
  const provider: AiProvider = {
    async generate(request) {
      asked.push(request.input);
      return {
        text: JSON.stringify({
          summary: ["The cover is dark teal and brass with a lighthouse, and no people on it"],
          open: [],
          changeNote: "",
          ...reply,
        }),
        inputTokens: 10,
        outputTokens: 5,
      };
    },
  };
  return { provider, asked };
}

async function setUp(db: Parameters<typeof addManagedProject>[0]) {
  const made = await addManagedProject(db);
  const admin = await addStaff(db, "admin");
  await setMaster(db, admin, { enabled: true });
  await setMode(db, admin, "card_changes", { mode: "auto" });
  return { ...made, admin };
}

const cardOf = async (db: Parameters<typeof setUp>[0], projectId: string, type: string) =>
  (await db.select().from(tasks).where(eq(tasks.projectId, projectId))).find((t) => t.clientType === type)!;

describe("which answers a card carries", () => {
  it("leaves out answers kept for writing only, and anything that looks like a secret", () => {
    const rows = briefRows("cover", { ...COVER, aboutBook: "My password is hunter22 and my login is george" });
    const text = rows.map((r) => `${r.label} ${r.value}`).join("\n");
    expect(text).toContain("lighthouse");
    expect(text).not.toContain("george@example.com");
    expect(text).not.toContain("978-1");
    expect(text).not.toContain("hunter22");
  });

  it("keeps ISBNs, prices and rights off formatting and publishing cards", () => {
    const answers = { title: "T", isbnEbook: "978-1", ebookPrice: "$4.99", ownsPublishingRights: true, formats: ["ebook"] };
    for (const type of ["formatting", "publishing"]) {
      const text = briefRows(type, answers).map((r) => r.value).join(" ");
      expect(text).not.toContain("978-1");
      expect(text).not.toContain("4.99");
    }
  });

  it("keeps a long answer whole, down to its last sentence", () => {
    const concept = `${"A white lighthouse at dusk with a storm coming in. ".repeat(12)}One concept with the woman and one without.`;
    expect(concept.length).toBeGreaterThan(600);
    expect(briefRows("cover", { ...COVER, concept }).find((r) => r.key === "concept")?.value).toBe(concept);
  });

  it("replaces only its own block and keeps what the PM wrote", () => {
    const mine = textComment([{ type: "text", text: "Use the brass from the old logo." }]);
    const first = withBriefBlock(mine, buildBriefBlock({ formLabel: "Cover design", rows: briefRows("cover", COVER), updatedOn: "1 Dec" }));
    const after = textComment([{ type: "text", text: "Added later by the PM." }]);
    const edited = { ...first, content: [...first.content, ...after.content] };
    const again = withBriefBlock(
      edited,
      buildBriefBlock({ formLabel: "Cover design", rows: briefRows("cover", { ...COVER, concept: "A ship in fog." }), updatedOn: "2 Dec" }),
    );
    const text = plainText(again);
    expect(text).toContain("Use the brass from the old logo.");
    expect(text).toContain("Added later by the PM.");
    expect(text).toContain("A ship in fog.");
    expect(text).not.toContain("lighthouse");
    expect(text.match(/From the client's brief/g)).toHaveLength(1);
  });

  it("says what changed between two readings", () => {
    const before = rowsRecord(briefRows("cover", COVER));
    const diff = diffRows(before, briefRows("cover", { ...COVER, concept: "A ship in fog.", subtitle: "A tale" }));
    expect(diff.changed.map((c) => c.label)).toEqual(["Cover concept"].map((l) => expect.stringContaining(l.split(" ")[0])));
    expect(diff.added).toHaveLength(1);
  });
});

describe("a card made, or a brief saved", () => {
  it("gives a card the brief that is already in, and keeps it up to date, without the AI", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", answers: COVER });
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      let cover = await cardOf(db, project.id, "cover");
      expect(cover.description).toContain("lighthouse");
      expect(cover.description).not.toContain("george@example.com");
      expect(cover.descriptionDoc).not.toBeNull();
      // The editing card draws on another form, so it has nothing yet.
      const editing = await cardOf(db, project.id, "editorial_review");
      expect(editing.description).toBeNull();

      await saveBrief(db, pm, project.id, "cover_design", { answers: { ...COVER, concept: "A ship in fog." } });
      cover = await cardOf(db, project.id, "cover");
      expect(cover.description).toContain("A ship in fog.");
      expect(cover.description).not.toContain("lighthouse");
    }));

  it("lets the PM edit around the block and refresh it on request", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", answers: COVER });
      const cover = await cardOf(db, project.id, "cover");
      const mine = textComment([{ type: "text", text: "Talk to the designer first." }]);
      await updateTask(db, pm, cover.id, { descriptionDoc: { ...cover.descriptionDoc!, content: [...mine.content, ...cover.descriptionDoc!.content] } });
      await refreshCardBrief(db, pm, cover.id);
      const after = await cardOf(db, project.id, "cover");
      expect(after.description).toContain("Talk to the designer first.");
      expect(after.description?.match(/From the client's brief/g)).toHaveLength(1);
    }));

  it("never reaches June: descriptions are not in what she is given", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", answers: COVER });
      const { context } = await buildAgentContext(db, project.id, { now: new Date() });
      expect(JSON.stringify(context)).not.toContain("From the client's brief");
      expect(JSON.stringify(context)).not.toContain("Kept up to date");
    }));
});

describe("the AI's reading", () => {
  it("writes what matters most, then comments when the client changes their answers, and can be undone", () =>
    rolledBack(async (db) => {
      const { pm, project, admin } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", answers: COVER });
      const { provider, asked } = fake();

      const first = await readCardBriefs(db, provider, CONFIG, { env: ENV });
      expect(first.some((r) => r.status === "written")).toBe(true);
      let cover = await cardOf(db, project.id, "cover");
      expect(cover.description).toContain("What matters most");
      expect(cover.description).toContain("dark teal and brass");
      // The AI is shown this card's answers only, never the written-only ones.
      expect(asked.join("\n")).not.toContain("george@example.com");
      // Nothing to say on the first fill.
      expect(await db.select().from(comments).where(eq(comments.taskId, cover.id))).toHaveLength(0);
      // Read again with nothing new: the AI is not asked again.
      const callsBefore = asked.length;
      await readCardBriefs(db, provider, CONFIG, { env: ENV });
      expect(asked.length).toBe(callsBefore);

      // Work has started, then the client changes their mind.
      await db.update(tasks).set({ stage: "in_progress" }).where(eq(tasks.id, cover.id));
      await saveBrief(db, pm, project.id, "cover_design", { answers: { ...COVER, concept: "A ship in fog, pale grey." } });
      cover = await cardOf(db, project.id, "cover");
      expect(cover.description).toContain("pale grey");
      expect(cover.description).not.toContain("What matters most"); // stale until read again
      const second = fake({ summary: ["Pale grey ship in fog now leads the cover"], changeNote: "Earlier sketches of the lighthouse may need another pass." });
      await readCardBriefs(db, second.provider, CONFIG, { env: ENV });
      cover = await cardOf(db, project.id, "cover");
      expect(cover.description).toContain("Pale grey ship in fog now leads the cover");
      const thread = await db.select().from(comments).where(eq(comments.taskId, cover.id));
      expect(thread).toHaveLength(1);
      expect(JSON.stringify(thread[0])).toContain("another pass");

      // The AI's note can be taken back, only while the description is as it left it.
      const [action] = await db
        .select()
        .from(aiActions)
        .where(and(eq(aiActions.kind, "card_changes")))
        .then((rows) => rows.filter((a) => (a.payload as { type?: string } | null)?.type === "update_description").slice(-1));
      await undoAiAction(db, admin, action.id);
      cover = await cardOf(db, project.id, "cover");
      expect(cover.description).not.toContain("Pale grey ship in fog now leads the cover");
      expect(cover.description).toContain("pale grey");
    }));

  it("sees the other forms, and reads a card's open questions again when another form comes in", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", answers: COVER });
      const unsure = fake({ open: ["Which trim size should the cover be made for?"] });
      await readCardBriefs(db, unsure.provider, CONFIG, { env: ENV });
      expect((await cardOf(db, project.id, "cover")).description).toContain("Which trim size");

      await saveBrief(db, pm, project.id, "formatting_publishing", {
        status: "submitted",
        answers: { fontPreferences: "Garamond throughout", ebookPrice: "$4.99" },
      });
      const { provider, asked } = fake();
      await readCardBriefs(db, provider, CONFIG, { env: ENV });
      const reading = asked.find((input) => input.includes("This work: Cover"));
      expect(reading).toContain("Garamond throughout");
      expect(reading).not.toContain("4.99");
      const cover = await cardOf(db, project.id, "cover");
      expect(cover.description).not.toContain("Which trim size");
      // The client changed nothing on this form, so nobody is told they did.
      expect(await db.select().from(comments).where(eq(comments.taskId, cover.id))).toHaveLength(0);
      const calls = asked.length;
      await readCardBriefs(db, provider, CONFIG, { env: ENV });
      expect(asked).toHaveLength(calls);
    }));

  it("does nothing when the autopilot is not on automatic for card changes", () =>
    rolledBack(async (db) => {
      const { pm, project, admin } = await setUp(db);
      await setMode(db, admin, "card_changes", { mode: "suggest" });
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "submitted", answers: COVER });
      const { provider, asked } = fake();
      await readCardBriefs(db, provider, CONFIG, { env: ENV });
      expect(asked).toHaveLength(0);
      // The exact answers are on the card all the same.
      expect((await cardOf(db, project.id, "cover")).description).toContain("lighthouse");
    }));

  it("keeps the answers off the card when the brief holds nothing for it", () =>
    rolledBack(async (db) => {
      const { pm, project } = await setUp(db);
      await addPlan(db, pm, project.id, { planCode: "publishing_kickstarter" });
      await saveBrief(db, pm, project.id, "cover_design", { status: "sent" });
      expect((await cardOf(db, project.id, "cover")).description).toBeNull();
      const rows = await db.select().from(briefs).where(eq(briefs.projectId, project.id));
      expect(rows).toHaveLength(1);
    }));
});
