import { markAttachmentSent, openAttachment, removeAttachment } from "@/server/attachments";
import { route } from "@/server/route";

// Both check that this person can read the card the file is on.
export const GET = route(
  async ({ db, staff, params }) => {
    const file = await openAttachment(db, staff, params.id);
    const plain = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    const encoded = encodeURIComponent(file.name).replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "content-type": file.contentType,
        "content-length": String(file.bytes.byteLength),
        // Always saved, never opened as a page of this site.
        "content-disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, no-store",
      },
    });
  },
  { access: "anyone" },
);

export const PATCH = route(
  async ({ db, staff, params, body }) => markAttachmentSent(db, staff, params.id, await body()),
);

export const DELETE = route(({ db, staff, params }) => removeAttachment(db, staff, params.id), {
  access: "anyone",
});
