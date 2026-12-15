// What June and the AI may say about how we work: drafts are never used, only an admin
// approves, and nothing approved for a client carries a price, a promise or a count.
import { describe, expect, it } from "vitest";

import { approveAllKnowledge, approvedKnowledge, KNOWLEDGE_SEED, knowledgeBlock, knowledgeProblem, saveKnowledge, seedKnowledge } from "../src/server/knowledge";
import { hardRulesBlock } from "../src/lib/hard-rules";
import { AUTOPILOT_NEVER } from "../src/lib/ai-autopilot";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

describe("the knowledge base", () => {
  it("uses nothing until an admin approves it", () =>
    rolledBack(async (db) => {
      expect((await seedKnowledge(db)).added).toBe(KNOWLEDGE_SEED.length);
      expect((await seedKnowledge(db)).added).toBe(0);
      expect(await approvedKnowledge(db)).toEqual([]);
      expect(knowledgeBlock([])).toBe("");
      const pm = await addStaff(db, "pm");
      await expect(approveAllKnowledge(db, pm)).rejects.toMatchObject({ status: 403 });
      const admin = await addStaff(db, "admin");
      const { approved, left } = await approveAllKnowledge(db, admin);
      expect([approved, left]).toEqual([KNOWLEDGE_SEED.length, 0]);
      const forClients = await approvedKnowledge(db, "client_safe");
      expect(forClients.some((e) => e.topic === "staff_tone")).toBe(false);
      expect((await approvedKnowledge(db, "staff")).some((e) => e.topic === "staff_tone")).toBe(true);
      expect(knowledgeBlock(forClients)).toContain("APPROVED KNOWLEDGE");
    }));

  it("refuses wording with a price, a promise or a count of rounds", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      for (const answer of ["It costs $499.", "We guarantee a bestseller.", "You get 3 rounds of changes.", "It takes 10 business days."]) {
        expect(knowledgeProblem(answer), answer).not.toBeNull();
        await expect(
          saveKnowledge(db, admin, { topic: "bad", audience: "client_safe", question: "How does it work?", answer, state: "approved" }),
        ).rejects.toMatchObject({ status: 400 });
      }
      // Saying we never ask for a password is fine.
      expect(knowledgeProblem("We will never ask for your password.")).toBeNull();
      for (const entry of KNOWLEDGE_SEED) if (entry.audience === "client_safe") expect(knowledgeProblem(`${entry.question} ${entry.answer}`), entry.topic).toBeNull();
    }));
});

describe("the rules both agents keep", () => {
  it("are one list, with every thing the AI never does", () => {
    const all = hardRulesBlock("all");
    for (const never of AUTOPILOT_NEVER) expect(all.toLowerCase()).toContain(never.slice(1, 30).toLowerCase());
    expect(hardRulesBlock("client")).toContain("Never give or hint at a price");
  });
});
