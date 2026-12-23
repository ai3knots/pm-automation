// Which files may be put on a card, and how they are described. The server holds
// to these; the screens use the same ones, so as to refuse early.

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * The kinds accepted, each with the type it is served as. Anything a browser
 * would run, such as web pages, scripts and SVG pictures, is left out.
 */
export const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  odt: "application/vnd.oasis.opendocument.text",
  rtf: "application/rtf",
  txt: "text/plain",
  csv: "text/csv",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  tif: "image/tiff",
  tiff: "image/tiff",
  psd: "image/vnd.adobe.photoshop",
  ai: "application/postscript",
  indd: "application/octet-stream",
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  zip: "application/zip",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

export const ACCEPTED_FILES = Object.keys(FILE_TYPES)
  .map((extension) => `.${extension}`)
  .join(",");

export const extensionOf = (name: string) =>
  name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";

/** The pictures a small preview is made of. */
const PREVIEWED = new Set(["png", "jpg", "jpeg", "gif", "webp", "tif", "tiff"]);
export const hasPreview = (name: string) => PREVIEWED.has(extensionOf(name));
export type PreviewSize = "small" | "large";

const MAX_NAME = 150;

/** The file's own name without any folders or invisible characters, shortened if long. */
export function cleanFileName(name: string) {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  // Control and formatting characters can make a name read as something it is not.
  const plain = base.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  if (plain.length <= MAX_NAME) return plain;
  const extension = extensionOf(plain);
  return `${plain.slice(0, MAX_NAME - extension.length - 1)}.${extension}`;
}

/** Why this file cannot be added, or null if it can. */
export function fileRefusal(name: string, size: number): string | null {
  const clean = cleanFileName(name);
  if (!clean) return "The file needs a name";
  if (!Object.hasOwn(FILE_TYPES, extensionOf(clean))) {
    return `${clean}: that kind of file cannot be added`;
  }
  if (size === 0) return `${clean}: the file is empty`;
  if (size > MAX_FILE_BYTES) return `${clean}: files can be up to 20 MB`;
  return null;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
