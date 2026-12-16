import { markAttachmentSent, openAttachment, removeAttachment } from "@/server/attachments";
import { fileResponse } from "@/server/file-response";
import { route } from "@/server/route";

// Both check that this person can read the card the file is on.
export const GET = route(
  async ({ db, staff, params }) => fileResponse(await openAttachment(db, staff, params.id)),
  { access: "anyone" },
);

export const PATCH = route(
  async ({ db, staff, params, body }) => markAttachmentSent(db, staff, params.id, await body()),
);

export const DELETE = route(({ db, staff, params }) => removeAttachment(db, staff, params.id), {
  access: "anyone",
});
