import { listBoardProjects } from "@/server/boards";
import { route } from "@/server/route";

// ?mine=true limits the board to the signed-in person's projects.
export const GET = route(({ db, staff, query }) =>
  listBoardProjects(db, staff, { mine: query.get("mine") === "true" }),
);
