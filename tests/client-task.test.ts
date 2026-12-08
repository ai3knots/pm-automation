// A client-facing task: no way of moving it may get round PM approval or the
// client's own answer.
import { describe, expect, it } from "vitest";

import {
  type ClientCard,
  clientMove,
  clientStatus,
  type ClientViewer,
  resumeStageAfter,
  whoseMove,
} from "../src/lib/client-task";
import type { ReviewState } from "../src/lib/domain";
import { TASK_STAGES, type TaskStage } from "../src/lib/task-board";

const pm: ClientViewer = { manages: true, reviews: true, works: false };
const am: ClientViewer = { manages: true, reviews: false, works: false };
const worker: ClientViewer = { manages: false, reviews: false, works: true };
const outsider: ClientViewer = { manages: false, reviews: false, works: false };

const card = (stage: TaskStage, over: Partial<ClientCard> = {}): ClientCard => ({
  stage,
  resumeStage: null,
  review: null,
  canSubmit: true,
  ...over,
});

const REVIEWS: (ReviewState | null)[] = [
  null,
  "awaiting_review",
  "ready_to_send",
  "returned",
  "sent",
  "client_approved",
  "client_changes",
  "lapsed",
];

/** Every combination of where a card is, where it is dragged and who drags it. */
const every = TASK_STAGES.flatMap((stage) =>
  [null, ...TASK_STAGES].flatMap((resumeStage) =>
    REVIEWS.flatMap((review) =>
      [true, false].flatMap((canSubmit) =>
        TASK_STAGES.flatMap((to) =>
          [pm, am, worker, outsider].map((viewer) => ({
            from: { stage, resumeStage, review, canSubmit },
            to,
            viewer,
            move: clientMove({ stage, resumeStage, review, canSubmit }, viewer, to),
          })),
        ),
      ),
    ),
  ),
);

describe("the gates on a client-facing task", () => {
  it("completes only through the client's approval, or by restoring one already completed", () => {
    for (const { from, to, move } of every) {
      if (to !== "completed" || move.kind === "refused") continue;
      if (move.kind === "form") {
        expect(move.form).toBe("client_approve");
        expect(from).toMatchObject({ stage: "waiting", review: "sent" });
      } else {
        expect(move.kind).toBe("save");
        expect(from.resumeStage).toBe("completed");
        expect(["on_hold", "cancelled"]).toContain(from.stage);
      }
    }
  });

  it("sends only work the PM has approved", () => {
    const sends = every.filter(({ move }) => move.kind === "form" && move.form === "send");
    expect(sends.length).toBeGreaterThan(0);
    for (const { from } of sends) {
      expect(from).toMatchObject({ stage: "review", review: "ready_to_send" });
    }
  });

  it("lets nobody but the PM or an admin return or withdraw", () => {
    for (const { move, viewer } of every) {
      if (move.kind === "form" && (move.form === "return" || move.form === "withdraw_decision")) {
        expect(viewer).toBe(pm);
      }
    }
  });

  it("lets a person working on it move it, submit it and nothing more", () => {
    for (const { move, viewer } of every) {
      if (viewer === outsider) expect(move.kind).toBe("refused");
      if (viewer === worker) expect(move.kind).not.toBe("form");
    }
    expect(clientMove(card("todo"), worker, "in_progress")).toEqual({ kind: "save" });
    expect(clientMove(card("in_progress"), worker, "review")).toEqual({ kind: "submit" });
    expect(clientMove(card("in_progress"), worker, "on_hold").kind).toBe("refused");
  });

  it("asks what is needed when work waits on the client before anything is sent", () => {
    expect(clientMove(card("in_progress"), am, "waiting")).toEqual({
      kind: "form",
      form: "ask_client",
    });
    expect(clientMove(card("waiting"), am, "in_progress")).toEqual({ kind: "save" });
    expect(clientMove(card("waiting"), am, "completed").kind).toBe("refused");
  });

  it("can wait for something towards the client's changes, and carry on", () => {
    const asked = { review: "client_changes", canSubmit: false } as const;
    expect(clientMove(card("in_progress", asked), am, "waiting")).toEqual({
      kind: "form",
      form: "ask_client",
    });
    expect(clientMove(card("waiting", asked), am, "in_progress")).toEqual({ kind: "save" });
    expect(clientMove(card("waiting", asked), am, "completed").kind).toBe("refused");
  });

  it("records the client's answer once it has been sent", () => {
    const sent = card("waiting", { review: "sent", canSubmit: false });
    expect(clientMove(sent, am, "completed")).toEqual({ kind: "form", form: "client_approve" });
    expect(clientMove(sent, am, "in_progress")).toEqual({ kind: "form", form: "client_changes" });
    expect(clientMove(sent, am, "todo").kind).toBe("refused");
  });

  it("goes back from being set aside to where it was", () => {
    const paused = card("on_hold", { resumeStage: "review", review: "lapsed" });
    expect(clientMove(paused, am, "review")).toEqual({ kind: "save" });
    expect(clientMove(paused, am, "in_progress")).toMatchObject({ kind: "refused" });
    expect(clientMove(card("cancelled", { resumeStage: "todo" }), am, "in_progress")).toEqual({
      kind: "save",
    });
  });

  it("remembers the stage it left when set aside, and forgets it afterwards", () => {
    expect(resumeStageAfter("review", "on_hold", null)).toBe("review");
    expect(resumeStageAfter("on_hold", "cancelled", "review")).toBe("review");
    expect(resumeStageAfter("on_hold", "review", "review")).toBeNull();
    expect(resumeStageAfter("todo", "in_progress", null)).toBeNull();
  });
});

describe("what a client-facing task reads as", () => {
  const sent = ["submitted", "approved", "sent_to_client"] as const;

  it("reads the stage as the status a client would be told", () => {
    expect(clientStatus("todo")).toBe("not_started");
    expect(clientStatus("in_progress")).toBe("in_progress");
    expect(clientStatus("review", ["submitted"])).toBe("internal_review");
    expect(clientStatus("waiting", [...sent])).toBe("with_client");
    expect(clientStatus("waiting")).toBe("in_progress");
    expect(clientStatus("in_progress", [...sent, "client_changes_requested"])).toBe(
      "changes_requested",
    );
    expect(clientStatus("waiting", [...sent, "client_changes_requested"])).toBe(
      "changes_requested",
    );
    expect(
      clientStatus("waiting", [...sent, "client_changes_requested", "client_decision_withdrawn"]),
    ).toBe("with_client");
    expect(clientStatus("completed", [...sent, "client_approved"])).toBe("approved");
    expect(clientStatus("on_hold")).toBe("on_hold");
    expect(clientStatus("cancelled", [], "review")).toBe("internal_review");
  });

  it("says whose move it is from the stage alone", () => {
    expect(TASK_STAGES.map(whoseMove)).toEqual([
      "team",
      "team",
      "team",
      "client",
      "nobody",
      "nobody",
      "nobody",
    ]);
  });
});
