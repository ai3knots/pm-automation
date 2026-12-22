

import type { ClientWorkType } from "./domain";
import type { Department } from "./roles";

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
