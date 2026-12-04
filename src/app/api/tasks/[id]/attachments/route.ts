import { addAttachment } from "@/server/attachments";
import { route } from "@/server/route";
import { readUpload } from "@/server/upload";

// Anyone who can read the card may add a file to it. The service checks that.
export const POST = route(
  async ({ db, staff, params, request }) =>
    addAttachment(db, staff, params.id, await readUpload(request)),
  { access: "anyone" },
);
