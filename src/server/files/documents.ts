// The text of a Word file or an EPUB, read here and not by the AI. For Word it also gives what
// reading the text alone loses: tracked changes, with who made them, and the margin comments.
import { unzipSync } from "fflate";

import { AppError } from "../errors";

export type TrackedChange = { kind: "added" | "removed"; author: string | null; text: string };
export type MarginComment = { author: string | null; text: string; on: string };
export type DocumentText = {
  /** As it reads with every change accepted. */
  paragraphs: string[];
  /** As it read before the tracked changes. The same as `paragraphs` when there are none. */
  before: string[];
  changes: TrackedChange[];
  comments: MarginComment[];
};

/** Unpacked, a file may be this large at most: a small zip can hold far more than memory does. */
const MAX_UNPACKED = 80 * 1024 * 1024;

function openZip(bytes: Uint8Array, wanted: (name: string) => boolean) {
  let total = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        if (!wanted(file.name)) return false;
        total += file.originalSize;
        if (total > MAX_UNPACKED) throw new Error("Too large");
        return true;
      },
    });
  } catch {
    throw new AppError(400, "That file could not be opened");
  }
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d",
};
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (!code.startsWith("#")) return NAMED[code.toLowerCase()] ?? whole;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });

const attribute = (attributes: string, name: string) => {
  const found = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return found ? decode(found[1] ?? found[2] ?? "") : null;
};

const tokens = () => /<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
const tidy = (text: string) => text.replace(/[ \u00a0]+/g, " ").trim();
const read = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : "");

/** The text of each margin comment, by its id. */
function commentsIn(xml: string) {
  const found = new Map<string, { author: string | null; text: string }>();
  let open: { id: string; author: string | null; text: string } | null = null;
  let inText = false;
  for (const [, close, name, attributes, , text] of xml.matchAll(tokens())) {
    if (text !== undefined) {
      if (open && inText) open.text += decode(text);
    } else if (name === "w:t") inText = !close;
    else if (name === "w:p" && close && open) open.text += " ";
    else if (name === "w:comment") {
      if (close && open) {
        found.set(open.id, { author: open.author, text: tidy(open.text) });
        open = null;
      } else if (!close) open = { id: attribute(attributes, "w:id") ?? "", author: attribute(attributes, "w:author"), text: "" };
    }
  }
  return found;
}

export function readWord(bytes: Uint8Array): DocumentText {
  const parts = openZip(bytes, (name) => /^word\/[^/]+\.xml$/i.test(name) || name === "_rels/.rels");
  const main =
    [...read(parts["_rels/.rels"]).matchAll(/<Relationship\s[^>]*>/g)]
      .map(([tag]) => tag)
      .find((tag) => /\/officeDocument"/.test(tag))
      ?.match(/Target="\/?([^"]+)"/)?.[1] ?? "word/document.xml";
  const xml = read(parts[main] ?? parts["word/document.xml"]);
  if (!xml) throw new AppError(400, "That file could not be opened");

  const out: DocumentText = { paragraphs: [], before: [], changes: [], comments: [] };
  const notes = commentsIn(read(parts["word/comments.xml"]));
  const anchors = new Map<string, string>();
  /** Changes still open, innermost last. Word splits one change over many runs. */
  const open: TrackedChange[] = [];
  let now = "";
  let was = "";
  let inText = false;
  // The same text box is written twice, once for older versions of Word.
  let fallback = 0;

  const write = (text: string) => {
    const removed = open.some((c) => c.kind === "removed");
    const added = open.some((c) => c.kind === "added");
    if (!removed) {
      now += text;
      for (const [id, on] of anchors) anchors.set(id, on + text);
    }
    if (!added) was += text;
    const change = open.at(-1);
    if (change) change.text += text;
  };

  for (const [, close, name, attributes, empty, text] of xml.matchAll(tokens())) {
    if (text !== undefined) {
      if (inText && fallback === 0) write(decode(text));
      continue;
    }
    if (name === "mc:Fallback" && !empty) fallback += close ? -1 : 1;
    if (fallback > 0) continue;
    if (name === "w:t" || name === "w:delText") inText = !close && !empty;
    else if (name === "w:tab" && !close && !attributes.includes("w:pos")) write("\t");
    else if ((name === "w:br" || name === "w:cr") && !close) write(" ");
    else if (name === "w:p" && close) {
      out.paragraphs.push(tidy(now));
      out.before.push(tidy(was));
      now = "";
      was = "";
    } else if (["w:ins", "w:del", "w:moveTo", "w:moveFrom"].includes(name) && !empty) {
      if (!close) {
        const kind = name === "w:ins" || name === "w:moveTo" ? "added" : "removed";
        open.push({ kind, author: attribute(attributes, "w:author"), text: "" });
      } else {
        const done = open.pop();
        if (done && done.text.trim()) out.changes.push({ ...done, text: tidy(done.text) });
      }
    } else if (name === "w:commentRangeStart") anchors.set(attribute(attributes, "w:id") ?? "", "");
    else if (name === "w:commentReference") {
      const id = attribute(attributes, "w:id") ?? "";
      const note = notes.get(id);
      if (note) out.comments.push({ ...note, on: tidy(anchors.get(id) ?? "") });
      anchors.delete(id);
    }
  }
  out.paragraphs = out.paragraphs.filter(Boolean);
  out.before = out.before.filter(Boolean);
  return out;
}

const BLOCK = /^(p|div|h[1-6]|li|tr|blockquote|section|article|br|hr|title|figcaption|dt|dd)$/i;

/** The words of a web page, a paragraph to each block. */
function pageText(html: string) {
  const paragraphs: string[] = [];
  let now = "";
  let hidden = 0;
  const end = () => {
    if (now.trim()) paragraphs.push(tidy(now.replace(/\s+/g, " ")));
    now = "";
  };
  for (const [, close, name, , empty, text] of html.matchAll(tokens())) {
    if (text !== undefined) {
      if (hidden === 0) now += decode(text);
    } else if (/^(head|script|style)$/i.test(name) && !empty) hidden = Math.max(0, hidden + (close ? -1 : 1));
    else if (BLOCK.test(name)) end();
  }
  end();
  return paragraphs;
}

/** An EPUB's text in reading order, with the title and author it gives itself. */
export function readEpub(bytes: Uint8Array) {
  const parts = openZip(bytes, (name) => /\.(opf|xhtml|html|htm|xml)$/i.test(name));
  const opfPath = read(parts["META-INF/container.xml"]).match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath ? read(parts[opfPath]) : "";
  if (!opfPath || !opf) throw new AppError(400, "That file could not be opened");
  const folder = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const items = new Map(
    [...opf.matchAll(/<(?:opf:)?item\s([^>]*)>/g)].map(([, a]) => [attribute(a, "id") ?? "", attribute(a, "href") ?? ""]),
  );
  const pages = [...opf.matchAll(/<(?:opf:)?itemref\s([^>]*)>/g)].map(([, a]) => items.get(attribute(a, "idref") ?? "") ?? "");
  const pathOf = (href: string) => {
    const path: string[] = [];
    let plain = href.split("#")[0];
    try {
      plain = decodeURIComponent(plain);
    } catch {
      // Kept as it is written.
    }
    for (const part of `${folder}${plain}`.split("/")) {
      if (part === "..") path.pop();
      else if (part && part !== ".") path.push(part);
    }
    return path.join("/");
  };
  const field = (name: string) => {
    const found = opf.match(new RegExp(`<dc:${name}[^>]*>([^<]*)<`));
    return found ? tidy(decode(found[1])) || null : null;
  };
  return {
    title: field("title"),
    author: field("creator"),
    paragraphs: pages.flatMap((href) => (href ? pageText(read(parts[pathOf(href)])) : [])),
  };
}
