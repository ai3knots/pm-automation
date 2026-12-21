// The eleven card stages: what is closed, what is unstarted, and who may move client work where.
import { describe, expect, it } from "vitest";

import { clientMoveRefusal, CLIENT_MANAGED_STAGES } from "../src/lib/client-task";
import {
  CLOSED_STAGES,
  isClosedStage,
  isUnstartedStage,
  moveRefusal,
  OPEN_STAGES,
  TASK_STAGE_LABELS,
  TASK_STAGES,
} from "../src/lib/task-board";

const owner = { id: "owner", role: "employee" as const };
const am = { id: "am", role: "project_manager_sales" as const };
const card = { ownerId: "owner", members: [], stage: "review" as const };

describe("the card stages", () => {
  it("are the eleven the team works to, in board order", () => {
    expect(TASK_STAGES.map((s) => TASK_STAGE_LABELS[s])).toEqual([
      "Project Onboarded",
      "To Do",
      "In Progress",
      "QA / Review",
      "Revisions",
      "Waiting for Feedback",
      "Ready for Client",
      "Completed",
      "On Hold",
      "Cancelled",
      "Published",
    ]);
  });

  it("close at Completed, Cancelled and Published, and nothing else", () => {
    expect([...CLOSED_STAGES].sort()).toEqual(["cancelled", "completed", "published"]);
    expect(TASK_STAGES.filter(isClosedStage)).toHaveLength(3);
  });

  it("count as open everything that is not closed", () => {
    expect([...OPEN_STAGES]).toEqual(TASK_STAGES.filter((s) => !isClosedStage(s)));
  });

  it("are unstarted only in Project Onboarded and To Do", () => {
    expect(TASK_STAGES.filter(isUnstartedStage)).toEqual(["onboarded", "todo"]);
  });
});

describe("who moves client work to the new stages", () => {
  it("lets the card's owner triage Project Onboarded and send work to Revisions", () => {
    expect(clientMoveRefusal(owner, { ...card, stage: "onboarded" }, "todo")).toBeNull();
    expect(clientMoveRefusal(owner, { ...card, stage: "review" }, "revisions")).toBeNull();
    expect(clientMoveRefusal(owner, { ...card, stage: "revisions" }, "review")).toBeNull();
  });

  it("keeps Ready for Client and Published for account management, in and out", () => {
    expect(CLIENT_MANAGED_STAGES).toContain("ready");
    expect(CLIENT_MANAGED_STAGES).toContain("published");
    expect(clientMoveRefusal(owner, card, "ready")).toMatch(/account management/);
    expect(clientMoveRefusal(owner, card, "published")).toMatch(/account management/);
    expect(clientMoveRefusal(owner, { ...card, stage: "ready" }, "revisions")).toMatch(/account management/);
    expect(clientMoveRefusal(am, card, "ready")).toBeNull();
    expect(clientMoveRefusal(am, { ...card, stage: "ready" }, "waiting")).toBeNull();
    expect(clientMoveRefusal(am, card, "published")).toBeNull();
  });

  it("lets only the owner or a manager publish an internal card, as with Completed", () => {
    const member = { id: "member", role: "employee" as const };
    const withMember = { ownerId: "owner", members: [{ id: "member" }], stage: "in_progress" as const };
    expect(moveRefusal(member, withMember, "published")).toMatch(/Only the owner/);
    expect(moveRefusal(owner, withMember, "published")).toBeNull();
    expect(moveRefusal(member, withMember, "revisions")).toBeNull();
    expect(moveRefusal(member, withMember, "ready")).toBeNull();
  });
});
