// What the projects board carries.
import type { ProjectDto, ClientWorkDto } from "./domain";
import type { ProjectHealthSummary } from "./health";

/** The team gets only what is named here: no client, price or target date. */
export type ListedProjectDto = Pick<
  ProjectDto,
  | "id"
  | "bookTitle"
  | "stage"
  | "state"
  | "icon"
  | "color"
  | "tags"
  | "pmId"
  | "pmName"
  | "amId"
  | "amName"
  | "additionalAms"
> &
  Partial<ProjectDto>;

/** Said of a book nothing is waiting on. The team is only told of its own cards. */
export const nothingWaits = (row: BoardProjectDto) =>
  row.project.clientId ? "Nothing is waiting on anyone." : "Nothing is waiting on your cards.";

export type BoardProjectDto = {
  project: ListedProjectDto;
  /** The most urgent thing someone is waiting on. */
  bottleneck: ClientWorkDto | null;
  /** How many pieces of client work someone is waiting on. */
  waiting: number;
  overdue: number;
  /** Null for the team, which is not told. */
  health: ProjectHealthSummary | null;
};
