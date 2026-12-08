// What the projects board carries.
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
