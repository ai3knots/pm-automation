// A client-facing task uses the same stages as an internal task, while keeping
// client-facing stages, field edits, and clientNextStep behind account roles.
import { describe, expect, it } from "vitest";

import {
  canReview,
  CLIENT_MANAGED_STAGES,
  clientMoveRefusal,
  clientStatus,
  whoseMove,
} from "../src/lib/client-task";
import { TASK_STAGES, type TaskStage } from "../src/lib/task-board";

const pm = { id: "pm-1", role: "project_manager_sales" as const };
const am = { id: "am-1", role: "upseller" as const };
const admin = { id: "admin-1", role: "ceo" as const };
const worker = { id: "worker-1", role: "employee" as const };
const outsider = { id: "outsider-1", role: "employee" as const };

const card = (stage: TaskStage) => ({
  ownerId: worker.id,
  members: [{ id: "member-1" }],
  stage,
});

describe("client task stage permissions", () => {
  it("lets account management move any client task between any two stages", () => {
    for (const viewer of [pm, am, admin]) {
      for (const from of TASK_STAGES) {
        for (const to of TASK_STAGES) {
          if (from === to) {
            expect(clientMoveRefusal(viewer, card(from), to)).toMatch(/Already in/);
          } else {
            expect(clientMoveRefusal(viewer, card(from), to)).toBeNull();
          }
        }
      }
    }
  });

  it("lets assigned non-account workers move between team stages only", () => {
    const teamStages: TaskStage[] = ["todo", "in_progress", "review"];
    for (const from of teamStages) {
      for (const to of teamStages) {
        if (from === to) {
          expect(clientMoveRefusal(worker, card(from), to)).toMatch(/Already in/);
        } else {
          expect(clientMoveRefusal(worker, card(from), to)).toBeNull();
          expect(clientMoveRefusal({ id: "member-1", role: "employee" }, card(from), to)).toBeNull();
        }
      }
      for (const managed of CLIENT_MANAGED_STAGES) {
        expect(clientMoveRefusal(worker, card(from), managed)).not.toBeNull();
      }
    }
  });

  it("blocks non-account workers from moving a card out of client-managed stages", () => {
    for (const managed of CLIENT_MANAGED_STAGES) {
      for (const to of TASK_STAGES) {
        expect(clientMoveRefusal(worker, card(managed), to)).not.toBeNull();
      }
    }
  });

  it("blocks non-members without account duties", () => {
    expect(clientMoveRefusal(outsider, card("todo"), "in_progress")).not.toBeNull();
  });

  it("lets managers, account leads, and the project PM review", () => {
    expect(canReview(admin, null)).toBe(true);
    expect(canReview(pm, pm.id)).toBe(true);
    expect(canReview(pm, null)).toBe(false);
    expect(canReview(am, am.id)).toBe(true);
    expect(canReview(am, null)).toBe(false);
    expect(canReview(worker, worker.id)).toBe(false);
  });
});

describe("what a client-facing task reads as", () => {
  it("maps every stage 1:1 to a client-safe status", () => {
    expect(TASK_STAGES.map(clientStatus)).toEqual([
      "not_started", // onboarded
      "not_started", // todo
      "in_progress",
      "internal_review", // review
      "revising",
      "with_client", // waiting
      "ready_to_send",
      "approved", // completed
      "on_hold",
      "on_hold", // cancelled
      "published",
    ]);
  });

  it("says whose move it is from the stage alone", () => {
    expect(TASK_STAGES.map(whoseMove)).toEqual([
      "team", // onboarded
      "team", // todo
      "team", // in progress
      "team", // review
      "team", // revisions
      "client", // waiting
      "team", // ready: the account team sends it
      "nobody", // completed
      "nobody", // on hold
      "nobody", // cancelled
      "nobody", // published
    ]);
  });
});
