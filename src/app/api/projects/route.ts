import { createProject, listProjects } from "@/server/projects";
import { route } from "@/server/route";

export const GET = route(({ db }) => listProjects(db));
export const POST = route(async ({ db, staff, body }) => createProject(db, staff, await body()));
