import { addProjectMembers, listProjectMembers } from "@/server/project-members";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => ({ members: await listProjectMembers(db, staff, params.id) }),
  { require: "projects.read" },
);

export const POST = route(
  async ({ db, staff, params, body }) => ({
    members: await addProjectMembers(db, staff, params.id, await body()),
  }),
  { require: "projects.team.assign" },
);
