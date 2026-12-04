// Reads an uploaded file, giving up as soon as it is clearly too big.
import "server-only";

import { MAX_FILE_BYTES } from "@/lib/attachments";

import { AppError } from "./errors";

// Room for the form's own wrapping around the file.
const LIMIT = MAX_FILE_BYTES + 64 * 1024;
const TOO_BIG = "Files can be up to 20 MB";

async function limitedBody(request: Request) {
  if (Number(request.headers.get("content-length")) > LIMIT) throw new AppError(413, TOO_BIG);
  const chunks: Uint8Array[] = [];
  let size = 0;
  // The type of a request's body does not say that it can be read in turn; in Node it can.
  const parts = (request.body ?? []) as unknown as AsyncIterable<Uint8Array>;
  for await (const chunk of parts) {
    size += chunk.byteLength;
    if (size > LIMIT) throw new AppError(413, TOO_BIG);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readUpload(request: Request) {
  const body = await limitedBody(request);
  const type = request.headers.get("content-type") ?? "";
  const form = await new Response(body, { headers: { "content-type": type } })
    .formData()
    .catch(() => {
      throw new AppError(400, "Send the file as a form");
    });
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError(400, "Choose a file");
  const commentId = form.get("commentId");
  return {
    name: file.name,
    bytes: new Uint8Array(await file.arrayBuffer()),
    commentId: typeof commentId === "string" ? commentId : null,
  };
}
