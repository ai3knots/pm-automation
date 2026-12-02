// Copying a brief into the book details.
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import type { StaffDto } from "../src/lib/domain";
import { getBookDetails, saveBookDetails } from "../src/server/book-details";
import { fillFromBrief, previewBriefFill } from "../src/server/brief-fill";
import { saveBrief } from "../src/server/briefs";
import { listTimeline } from "../src/server/timeline";
import { addProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

const answer = (db: Db, pm: StaffDto, projectId: string, type: string, answers: object) =>
  saveBrief(db, pm, projectId, type, { answers });

describe("filling book details from a brief", () => {
  it("copies answers into empty details, converting the eBook price", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await answer(db, pm, project.id, "formatting_publishing", {
        title: project.bookTitle,
        subtitle: "FILLED-SUBTITLE",
        authorName: "A. Author",
        formats: ["ebook", "paperback"],
        platforms: ["amazon_kdp"],
        bookDescription: "About the book",
        ownsPublishingRights: true,
        ebookPrice: "$4.99",
        printPrice: "12.99 paperback, 19.99 hardcover",
      });
      const preview = await previewBriefFill(db, project.id, "formatting_publishing");
      expect(await getBookDetails(db, project.id)).toBeNull();
      expect(preview.fill).toContainEqual({
        field: "formats",
        label: "Formats",
        value: "eBook, Paperback",
      });
      expect(preview.byHand).toMatchObject([{ label: "Print prices" }]);

      await fillFromBrief(db, pm, project.id, "formatting_publishing");
      expect(await getBookDetails(db, project.id)).toMatchObject({
        subtitle: "FILLED-SUBTITLE",
        description: "About the book",
        ebookPriceCents: 499,
        paperbackPriceCents: null,
        ownsPublishingRights: true,
      });
      const timeline = JSON.stringify(await listTimeline(db, project.id));
      expect(timeline).toContain("filled from the Formatting and Publishing Brief");
      expect(timeline).not.toContain("FILLED-SUBTITLE");
    }));

  it("never overwrites, and reports disagreements including the title", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await saveBookDetails(db, pm, project.id, {
        authorName: "Recorded Name",
        trimSizes: ["6x9", "5x8"],
      });
      await answer(db, pm, project.id, "cover_design", {
        title: "Another Title",
        authorName: "Brief Name",
        trimSizes: ["5x8", "6x9"],
        keywords: ["one"],
      });
      const result = await fillFromBrief(db, pm, project.id, "cover_design");
      expect(result.differs.map((d) => d.label)).toEqual(["Title", "Author or pen name"]);
      expect(result.fill.map((f) => f.field)).toEqual(["keywords"]);
      expect(await getBookDetails(db, project.id)).toMatchObject({
        authorName: "Recorded Name",
        keywords: ["one"],
      });
      expect((await fillFromBrief(db, pm, project.id, "cover_design")).fill).toEqual([]);
    }));

  it("leaves a price it cannot read for a person", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await answer(db, pm, project.id, "formatting_publishing", { ebookPrice: "around five" });
      const result = await fillFromBrief(db, pm, project.id, "formatting_publishing");
      expect(result).toMatchObject({ fill: [], byHand: [{ label: "eBook price" }] });
    }));

  it("does not treat artwork answers as book facts", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await answer(db, pm, project.id, "illustration", {
        authorName: "A",
        sizes: ["8x8"],
        keywords: ["watercolour"],
      });
      const { fill } = await previewBriefFill(db, project.id, "illustration");
      expect(fill.map((f) => f.field)).toEqual(["authorName"]);
    }));

  it("needs answers to work from", () =>
    rolledBack(async (db) => {
      const { project } = await addProject(db);
      await expect(previewBriefFill(db, project.id, "cover_design")).rejects.toThrow(/no answers/);
    }));
});
