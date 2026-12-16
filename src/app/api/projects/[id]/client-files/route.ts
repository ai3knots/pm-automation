import { listProjectClientFiles } from "@/server/project-files";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => listProjectClientFiles(db, params.id));
