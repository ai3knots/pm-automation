import { listBoardDeliverables } from "@/server/boards";
import { route } from "@/server/route";

// ?mine=true limits to the signed-in person's work; ?project=<id> to one project.
export const GET = route(({ db, staff, query }) =>
  listBoardDeliverables(db, staff, {
    mine: query.get("mine") === "true",
    projectId: query.get("project") ?? undefined,
  }),
);
