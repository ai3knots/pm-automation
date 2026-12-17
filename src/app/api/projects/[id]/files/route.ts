import { listProjectFiles } from "@/server/project-files";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => ({ files: await listProjectFiles(db, staff, params.id) }),
  { require: "projects.read" },
);
