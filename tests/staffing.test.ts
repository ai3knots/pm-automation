// Which department head each kind of client work goes to.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { staffUsers } from "../src/db/schema";
import { headFor } from "../src/server/ai/staffing";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("the head a card goes to", () => {
  it("follows the kind of work", () =>
    rolledBack(async (db) => {
      await db.update(staffUsers).set({ isActive: false });
      const writing = await addStaff(db, "writing_head");
      const design = await addStaff(db, "design_head");
      const web = await addStaff(db, "development_head");
      const publishing = await addStaff(db, "publishing_smm_head");
      const to = async (clientType: Parameters<typeof headFor>[1]["clientType"], title = "Work") =>
        (await headFor(db, { clientType, title }))?.id ?? null;

      for (const type of ["manuscript", "editorial_review", "proofreading"] as const) expect(await to(type)).toBe(writing.id);
      for (const type of ["cover", "illustrations"] as const) expect(await to(type)).toBe(design.id);
      for (const type of ["formatting", "publishing"] as const) expect(await to(type)).toBe(publishing.id);
      expect(await to("other", "3-page author website")).toBe(web.id);
      expect(await to("other", "Audiobook")).toBeNull();
      expect(await to(null)).toBeNull();

      await db.update(staffUsers).set({ isActive: false }).where(eq(staffUsers.id, design.id));
      expect(await to("cover")).toBeNull();
    }));
});
