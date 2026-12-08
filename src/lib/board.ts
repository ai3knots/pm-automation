// What the projects board carries, and the forms a move on a client-facing card
// can open. The gates themselves are in client-task.ts.
import type { ProjectDto, StaffDeliverableDto } from "./domain";
import type { ProjectHealthSummary } from "./health";

export type BoardProjectDto = {
  project: ProjectDto;
  /** The most urgent thing someone is waiting on. */
  bottleneck: StaffDeliverableDto | null;
  /** How many deliverables someone is waiting on. */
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
