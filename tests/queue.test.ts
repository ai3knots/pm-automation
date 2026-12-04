import { describe, expect, it } from "vitest";

import type { MyWorkDto, RoundSummary } from "../src/lib/domain";
import { needsYou } from "../src/lib/queue";

const today = "2026-12-02";
const book = { projectId: "p", bookTitle: "Book" };
const rounds: RoundSummary = { used: 1, policy: "limited", allowed: 0, source: "Plan", over: 1 };
const empty: MyWorkDto = {
  concerns: [],
  proposals: [],
  attention: [],
  reviews: [],
  overAllowance: [],
  projects: [],
  tasks: [],
  boards: [],
  mentions: [],
  today,
};

describe("what needs this person now", () => {
  it("shows a deliverable once, with every reason it is asking", () => {
    const list = needsYou({
      ...empty,
      attention: [
        { ...book, kind: "deliverable", id: "d", title: "Cover v1", who: "Ana", dueDate: "2026-12-01", overdue: true, canFinish: false },
      ],
      reviews: [
        { ...book, deliverableId: "d", title: "Cover v1", state: "awaiting_review", dueDate: "2026-12-01" },
      ],
      overAllowance: [{ ...book, deliverableId: "d", title: "Cover v1", rounds }],
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ overdue: true, review: "awaiting_review", rounds, who: "Ana" });
  });

  it("puts late work first, then today's, then reviews, then allowances", () => {
    const list = needsYou({
      ...empty,
      attention: [
        { ...book, kind: "task", id: "today", title: "Today", who: null, dueDate: today, overdue: false, canFinish: true },
        { ...book, kind: "deliverable", id: "late", title: "Late", who: null, dueDate: "2026-11-20", overdue: true, canFinish: false },
      ],
      reviews: [
        { ...book, deliverableId: "send", title: "Send", state: "ready_to_send", dueDate: null },
        { ...book, deliverableId: "review", title: "Review", state: "awaiting_review", dueDate: "2027-01-01" },
      ],
      overAllowance: [{ ...book, deliverableId: "over", title: "Over", rounds }],
    });
    expect(list.map((item) => item.id)).toEqual(["late", "today", "review", "send", "over"]);
  });

  it("puts a major concern ahead of everything else", () => {
    const list = needsYou({
      ...empty,
      attention: [
        { ...book, kind: "deliverable", id: "late", title: "Late", who: null, dueDate: "2026-11-20", overdue: true, canFinish: false },
      ],
      concerns: [{ ...book, id: "c", summary: "Unhappy about the dates", ownerName: "Ana" }],
    });
    expect(list.map((item) => item.id)).toEqual(["c", "late"]);
    expect(list[0]).toMatchObject({ kind: "concern", title: "Unhappy about the dates", who: "Ana" });
  });

  it("marks a review as late from its own date", () => {
    const [item] = needsYou({
      ...empty,
      reviews: [
        { ...book, deliverableId: "d", title: "Cover v1", state: "awaiting_review", dueDate: "2026-11-30" },
      ],
    });
    expect(item).toMatchObject({ overdue: true, dueToday: false });
  });
});
