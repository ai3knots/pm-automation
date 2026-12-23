import { fileResponse } from "@/server/file-response";
import { previewResponse } from "@/server/preview";
import { openProjectClientFile } from "@/server/project-files";
import { route } from "@/server/route";

export const GET = route(async ({ db, params, query }) => {
  const file = await openProjectClientFile(db, params.id, params.fileId);
  return query.has("preview") ? previewResponse(file, query.get("preview")) : fileResponse(file);
});
