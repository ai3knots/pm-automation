// Choosing who does a piece of client work. Code decides who may be chosen (active, in the right
// department, with room); the AI only ranks that short list and says why. Pure, so the screen and
// the server agree.
import { z } from "zod";

import type { ClientWorkType } from "./domain";
import type { Department } from "./roles";

export const ASSIGNMENT_PROMPT_VERSION = "assignment-1";

/** The department whose people do each kind of client work. "other" has none: a person decides. */
export const WORK_DEPARTMENT: Record<ClientWorkType, Department | null> = {
  editorial_review: "editing",
  proofreading: "editing",
  manuscript: "writing",
  cover: "cover_design",
  illustrations: "cover_design",
  formatting: "publishing",
  publishing: "publishing",
  other: null,
};

/**
 * The kinds of work the AI may hand to someone by itself, while it has not started. Anything
 * else it suggests, and a person decides in the Agent inbox.
 */
export const ROUTINE_WORK: readonly ClientWorkType[] = ["proofreading", "formatting", "cover"];

/** A person is only overloaded for this purpose when someone else has this many hours less. */
export const REASSIGN_MARGIN_HOURS = 16;

export const assignmentResult = z.strictObject({
  choices: z
    .array(
      z.strictObject({
        cardId: z.string().min(1).max(60),
        /** One of the candidates listed for that card. */
        staffId: z.string().min(1).max(60),
        rationale: z.string().min(1).max(300),
        evidence: z.array(z.string().max(200)).max(5),
      }),
    )
    .max(5),
});
export type AssignmentResult = z.infer<typeof assignmentResult>;

export type Candidate = {
  id: string;
  name: string;
  department: Department;
  openCards: number;
  openHours: number;
  overdue: number;
  /** Cards they have, or had, on this book. */
  onThisBook: number;
  /** Cards of this kind they have finished, anywhere. */
  finishedOfThisKind: number;
};
