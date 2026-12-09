// The worker keeps going when one of its jobs fails.
import { describe, expect, it } from "vitest";

import { runJobs } from "../src/server/worker-jobs";

describe("the worker's jobs", () => {
  it("each run, in order, and report what they did", async () => {
    const lines: string[] = [];
    const order: string[] = [];
    const results = await runJobs(
      [
        { name: "forms", run: async () => (order.push("forms"), "2 new submissions taken in") },
        { name: "mail", run: async () => (order.push("mail"), null) },
      ],
      (line) => lines.push(line),
    );
    expect(order).toEqual(["forms", "mail"]);
    expect(results).toEqual([
      { name: "forms", ok: true, note: "2 new submissions taken in" },
      { name: "mail", ok: true, note: null },
    ]);
    expect(lines).toEqual(["forms: 2 new submissions taken in"]);
  });

  it("carry on after one fails", async () => {
    const lines: string[] = [];
    const results = await runJobs(
      [
        { name: "mail", run: async () => { throw new Error("the mailbox said no"); } },
        { name: "reminders", run: async () => "1 raised" },
      ],
      (line) => lines.push(line),
    );
    expect(results.map((r) => r.ok)).toEqual([false, true]);
    expect(lines).toEqual(["mail failed: the mailbox said no", "reminders: 1 raised"]);
  });
});
