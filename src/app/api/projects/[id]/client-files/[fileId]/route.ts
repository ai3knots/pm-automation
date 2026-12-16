import { fileResponse } from "@/server/file-response";
import { openProjectClientFile } from "@/server/project-files";
import { route } from "@/server/route";

export const GET = route(async ({ db, params }) =>
  fileResponse(await openProjectClientFile(db, params.id, params.fileId)),
);
