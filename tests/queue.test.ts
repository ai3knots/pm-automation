import { describe, expect, it } from "vitest";

import type { MyWorkDto } from "../src/lib/domain";
import { needsYou } from "../src/lib/queue";

const today = "2026-12-02";
const book = { projectId: "p", bookTitle: "Book" };
const empty: MyWorkDto = {
  concerns: [],
  proposals: [],
  briefings: [],
  attention: [],
  projects: [],
  tasks: [],
  boards: [],
  mentions: [],
  today,
};

describe("what needs this person now", () => {
  it("puts late work first, then today's", () => {
    const list = needsYou({
      ...empty,
      attention: [
        { ...book, kind: "task", id: "today", title: "Today", who: null, dueDate: today, overdue: false, canFinish: true },
        { ...book, kind: "client", id: "late", title: "Late", who: null, dueDate: "2026-11-20", overdue: true, canFinish: false },
      ],
    });
    expect(list.map((item) => item.id)).toEqual(["late", "today"]);
  });

  it("puts a major concern ahead of everything else", () => {
    const list = needsYou({
      ...empty,
      attention: [
        { ...book, kind: "client", id: "late", title: "Late", who: null, dueDate: "2026-11-20", overdue: true, canFinish: false },
      ],
      concerns: [{ ...book, id: "c", summary: "Unhappy about the dates", ownerName: "Ana" }],
    });
    expect(list.map((item) => item.id)).toEqual(["c", "late"]);
    expect(list[0]).toMatchObject({ kind: "concern", title: "Unhappy about the dates", who: "Ana" });
  });
});
