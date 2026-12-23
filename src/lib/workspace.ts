// What the project workspace shows about one client, beside the chat.
import type { ProposalDto } from "./agent";
import type { PlanStep, QuestionDto } from "./client-agent";
import type { FactDto } from "./client-facts";
import type { RecentDto } from "./client-history";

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
  /** Ids of the facts June may use once they are confirmed. */
  juneFacts: string[];
  /** Whether this person answers for the client, so may steer its agent. */
  canManage: boolean;
  proposals: ProposalDto[];
  heldCalls: { id: string; bookTitle: string; what: string; reason: string; earliestAt: string }[];
  /** The client's emails that are on no book yet. */
  unfiled: { id: string; subject: string; occurredAt: string }[];
  /** What others and the agent did since the last working day. */
  recent: RecentDto;
};
