import { addProjectMembers, getProjectTeam } from "@/server/project-members";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff, params }) => getProjectTeam(db, staff, params.id),
  { require: "projects.read" },
);

export const POST = route(
  async ({ db, staff, params, body }) => ({
    members: await addProjectMembers(db, staff, params.id, await body()),
  }),
  { require: "projects.team.assign" },
);
