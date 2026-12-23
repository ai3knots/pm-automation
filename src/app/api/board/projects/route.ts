import { listBoardProjects } from "@/server/boards";
import { route } from "@/server/route";

// ?mine=true limits it to the signed-in person's projects, ?client=id to one client's.
export const GET = route(
  ({ db, staff, query }) =>
    listBoardProjects(db, staff, {
      mine: query.get("mine") === "true",
      clientId: query.get("client") ?? undefined,
    }),
  { require: "projects.read" },
);
