// What the projects board carries, and the forms a move on a client-facing card
// can open. The gates themselves are in client-task.ts.
import type { ProjectDto, ClientWorkDto } from "./domain";
import type { ProjectHealthSummary } from "./health";

export type BoardProjectDto = {
  project: ProjectDto;
  /** The most urgent thing someone is waiting on. */
  bottleneck: ClientWorkDto | null;
  /** How many pieces of client work someone is waiting on. */
  waiting: number;
  overdue: number;
  health: ProjectHealthSummary;
};

export type BoardForm =
  | "return"
  | "send"
  | "client_approve"
  | "client_changes"
  | "new_version"
  | "withdraw_decision";
