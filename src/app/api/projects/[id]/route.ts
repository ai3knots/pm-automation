import { getProject, updateProject } from "@/server/projects";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getProject(db, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  updateProject(db, staff, params.id, await body()),
);
