// A small picture of an image file, so a list never loads the whole of a 20 MB cover.
import sharp from "sharp";

import { hasPreview, type PreviewSize } from "../lib/attachments";
import { AppError } from "./errors";

const WIDTH: Record<PreviewSize, number> = { small: 160, large: 1400 };
/** What the file really holds, whatever its name says. SVG and PDF are left out. */
const FORMATS = new Set(["png", "jpeg", "gif", "webp", "tiff"]);

export async function previewResponse(file: { name: string; bytes: Uint8Array }, size: string | null) {
  if (!hasPreview(file.name)) throw new AppError(404, "That file has no preview");
  const width = WIDTH[size === "large" ? "large" : "small"];
  let picture: Buffer;
  try {
    const image = sharp(file.bytes);
    const { format } = await image.metadata();
    if (!format || !FORMATS.has(format)) throw new Error("Not a picture");
    picture = await image
      .rotate()
      .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    throw new AppError(404, "That file has no preview");
  }
  return new Response(new Uint8Array(picture), {
    headers: {
      "content-type": "image/webp",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // A stored file never changes. Kept only in this person's browser, and not for long.
      "cache-control": "private, max-age=600",
    },
  });
}
