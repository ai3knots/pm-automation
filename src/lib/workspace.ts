// What the project workspace shows about one client, beside the chat.
import type { ProposalDto } from "./agent";
import type { AiActionDto } from "./ai-autopilot";
import type { PlanStep, QuestionDto } from "./client-agent";
import type { FactDto } from "./client-facts";

export type WorkspaceDto = {
  books: { id: string; bookTitle: string; active: boolean; handsOff: boolean }[];
  agent: {
    /** Off when every active book is marked hands off. */
    on: boolean;
    summary: string;
    bookLines: { bookId: string; line: string }[];
    steps: PlanStep[];
    waitingOn: string[];
    questions: QuestionDto[];
    instructions: { id: string; text: string; by: string; at: string }[];
    plannedAt: string | null;
  };
  /** What the agent knows, newest first. */
  facts: FactDto[];
  /** Whether this person answers for the client, so may steer its agent. */
  canManage: boolean;
  proposals: ProposalDto[];
  heldCalls: { id: string; bookTitle: string; what: string; reason: string; earliestAt: string }[];
  /** The client's emails that are on no book yet. */
  unfiled: { id: string; subject: string; occurredAt: string }[];
  activity: {
    id: string;
    at: string;
    kind: "agent" | "email" | "call";
    text: string;
    bookTitle: string | null;
    /** Set on what the agent did and can be taken back. */
    action?: Pick<AiActionDto, "id" | "undoable" | "undone">;
  }[];
};
