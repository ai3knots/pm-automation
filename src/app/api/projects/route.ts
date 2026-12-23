import { listProjects } from "@/server/projects";
import { route } from "@/server/route";

// ?mine=true limits the list to the signed-in person's projects.
export const GET = route(({ db, staff, query }) =>
  listProjects(db, { mineFor: query.get("mine") === "true" ? staff.id : undefined }, staff),
);
