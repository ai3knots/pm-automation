// Formatted text on its way to the ERP and back; here it is a document of ours. The ERP's API
// takes every tag out of a description, so it goes as plain lines, which the board shows as they
// are. A comment goes as Markdown. What a person writes there in the board's own editor comes back
// as HTML. A description is always compared as plain lines, so the same words are never an edit.
import {
  type BlockNode,
  type CommentDoc,
  type CommentMark,
  type InlineNode,
  lineText,
  type ListItemNode,
  type ListNode,
  MAX_LIST_DEPTH,
  mentionedIds,
  type ParagraphNode,
  textComment,
} from "./comment-doc";
import { textFromErp } from "./erp";

/** The ERP refuses a longer description. */
const MAX_ERP_CHARS = 20_000;
/** What makes the ERP's board read a text as HTML. The same list as its own. */
const IS_HTML = /<(p|ul|ol|li|br|strong|b|em|i|u|div|span|a|img)\b/i;

type Text = Extract<InlineNode, { type: "text" }>;
const paragraph = (content: InlineNode[]): ParagraphNode => ({ type: "paragraph", content });
const blank = (n: InlineNode) => n.type === "hardBreak" || (n.type === "text" && !n.text.trim());

/** Without spaces or line breaks at either end. */
function trimmed(content: InlineNode[]) {
  const kept = [...content];
  while (kept.length > 0 && blank(kept[0])) kept.shift();
  while (kept.length > 0 && blank(kept.at(-1)!)) kept.pop();
  return kept.map((n, i) => {
    if (n.type !== "text") return n;
    let text = n.text;
    if (i === 0) text = text.trimStart();
    if (i === kept.length - 1) text = text.trimEnd();
    return { ...n, text };
  });
}

const TYPED_BULLET = /^\s*[-•*]\s+/;

/** Lines typed inside one paragraph become paragraphs, and lines typed with a dash become a list. */
function shaped(blocks: BlockNode[]): BlockNode[] {
  const out: BlockNode[] = [];
  let typed: ListNode | null = null;
  for (const block of blocks) {
    if (block.type !== "paragraph") {
      typed = null;
      const content = block.content.flatMap((item): ListItemNode[] => {
        const inside = shaped(item.content);
        return inside.length > 0 ? [{ type: "listItem", content: inside }] : [];
      });
      if (content.length > 0) out.push({ type: block.type, content });
      continue;
    }
    const lines: InlineNode[][] = [[]];
    for (const n of block.content ?? []) {
      if (n.type !== "text") lines.at(-1)!.push(n);
      else {
        n.text.split(/\r?\n/).forEach((text, i) => {
          if (i > 0) lines.push([]);
          if (text) lines.at(-1)!.push({ ...n, text });
        });
      }
    }
    for (const line of lines) {
      const content = trimmed(line);
      if (content.length === 0) continue;
      const first = content[0];
      if (first.type === "text" && TYPED_BULLET.test(first.text)) {
        const item = trimmed([{ ...first, text: first.text.replace(TYPED_BULLET, "") }, ...content.slice(1)].filter((n) => n.type !== "text" || n.text));
        if (item.length === 0) continue;
        if (!typed) out.push((typed = { type: "bulletList", content: [] }));
        typed.content.push({ type: "listItem", content: [paragraph(item)] });
      } else {
        typed = null;
        out.push(paragraph(content));
      }
    }
  }
  return out;
}

/** The ERP takes out whatever looks like a tag, words and all. */
const untagged = (text: string) => text.replace(/<(?=[a-z/!?])/gi, "< ");

const words = (content: InlineNode[] | undefined, lineBreak: string) =>
  untagged((content ?? []).map((n) => (n.type === "hardBreak" ? lineBreak : n.type === "mention" ? `@${n.attrs.label}` : n.text)).join(""));

const LISTED = /^(•|\d+[.)]) /;

function linesOf(block: BlockNode): string[] {
  if (block.type === "paragraph") return words(block.content, "\n").split("\n").map((line) => line.replace(TYPED_BULLET, "• "));
  return block.content.flatMap((item, i) => {
    const said = item.content.flatMap((part) => (part.type === "paragraph" ? [words(part.content, " ").trim()] : [])).join(" ");
    // One inside another is shown at the same level, as the board drops the space in front of a line.
    const under = item.content.flatMap((part) => (part.type === "paragraph" ? [] : linesOf(part)));
    return [...(said ? [`${block.type === "bulletList" ? "•" : `${i + 1}.`} ${said}`] : []), ...under];
  });
}

/** A description as the ERP is sent it: a list under its heading, and space between the rest. Null when there is nothing in it. */
export function descriptionForErp(doc: CommentDoc | null | undefined, plain?: string | null): string | null {
  const from = doc ?? (plain ? textComment([{ type: "text", text: plain }]) : null);
  if (!from) return null;
  const lines = shaped(from.content).flatMap(linesOf).map((line) => line.trim()).filter(Boolean);
  return lines.map((line, i) => (i === 0 ? line : `${LISTED.test(line) ? "\n" : "\n\n"}${line}`)).join("").slice(0, MAX_ERP_CHARS) || null;
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™",
};

const decoded = (text: string) =>
  text
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
      if (name) return NAMED[name.toLowerCase()] ?? whole;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/\u00a0/g, " ");

const MARK_TAGS: Record<string, CommentMark> = { b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline" };
const attribute = (tag: string, name: string) => decoded(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? "").trim();

/** What the board's own editor saves, as a document of ours. Anything it holds that we cannot show keeps its words. */
function parsed(html: string): BlockNode[] {
  const root: BlockNode[] = [];
  const lists: ListNode[] = [];
  const marks: CommentMark[] = [];
  const links: { href: string; from: number }[] = [];
  let line: InlineNode[] = [];
  const flush = () => {
    const content = trimmed(line);
    line = [];
    if (content.length === 0) return;
    const list = lists.at(-1);
    if (!list) return void root.push(paragraph(content));
    if (list.content.length === 0) list.content.push({ type: "listItem", content: [] });
    list.content.at(-1)!.content.push(paragraph(content));
  };
  for (const [token] of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<[^>]*>|[^<]+|</g)) {
    const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(token);
    if (!tag) {
      const text = decoded(token).replace(/\s+/g, " ");
      const last = line.at(-1);
      // A space at the start of a line, or after another one, is not shown.
      const shown = !last || last.type === "hardBreak" || (last.type === "text" && last.text.endsWith(" ")) ? text.trimStart() : text;
      if (shown) line.push({ type: "text", text: shown, ...(marks.length > 0 && { marks: [...new Set(marks)].map((type) => ({ type })) }) });
      continue;
    }
    const [closing, name] = [tag[1] === "/", tag[2].toLowerCase()];
    if (MARK_TAGS[name]) {
      if (!closing) marks.push(MARK_TAGS[name]);
      else if (marks.includes(MARK_TAGS[name])) marks.splice(marks.lastIndexOf(MARK_TAGS[name]), 1);
    } else if (name === "br") line.push({ type: "hardBreak" });
    else if (name === "ul" || name === "ol") {
      flush();
      // Deeper than we allow, its items join the list around it.
      if (!closing && lists.length >= MAX_LIST_DEPTH) lists.push(lists.at(-1)!);
      else if (!closing) {
        const list: ListNode = { type: name === "ul" ? "bulletList" : "orderedList", content: [] };
        const parent = lists.at(-1);
        if (!parent) root.push(list);
        else {
          if (parent.content.length === 0) parent.content.push({ type: "listItem", content: [] });
          parent.content.at(-1)!.content.push(list);
        }
        lists.push(list);
      } else lists.pop();
    } else if (name === "li") {
      flush();
      if (!closing) lists.at(-1)?.content.push({ type: "listItem", content: [] });
    } else if (name === "a") {
      if (!closing) links.push({ href: attribute(token, "href"), from: line.length });
      else {
        const link = links.pop();
        const said = link && line.slice(link.from).map((n) => (n.type === "text" ? n.text : "")).join("");
        // The address is kept in words, as we have no links.
        if (link && /^https?:/i.test(link.href) && !said?.includes(link.href)) line.push({ type: "text", text: ` (${link.href})` });
      }
    } else if (name === "img") line.push({ type: "text", text: `[picture${attribute(token, "alt") ? `: ${attribute(token, "alt")}` : ""}]` });
    else if (name === "p" || name === "div") flush();
  }
  flush();
  return root;
}

/** The ERP's description as a document of ours, cut to `max` characters. Null when it has none. */
export function descriptionFromErp(value: string | null | undefined, max: number): CommentDoc | null {
  const text = textFromErp(value);
  if (!text) return null;
  const content = shaped(IS_HTML.test(text) ? parsed(text) : [paragraph([{ type: "text", text }])]);
  if (content.length === 0) return null;
  const doc: CommentDoc = { type: "doc", content };
  const said = lineText(doc);
  return said.length <= max ? doc : { type: "doc", content: shaped([paragraph([{ type: "text", text: said.slice(0, max) }])]) };
}

const URL_OR_TEXT = /(https?:\/\/[^\s<>]+)/;
const escapedMarkdown = (text: string) =>
  untagged(text)
    .split(URL_OR_TEXT)
    // An address is left alone, or it would no longer be made a link.
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/[\\`*_[\]<>~]/g, "\\$&").replace(/&(?=#?\w+;)/g, "\\&")))
    .join("");

function inlineMarkdown(content: InlineNode[], indent: string) {
  const said = content
    .map((n) => {
      if (n.type === "hardBreak") return "\n";
      if (n.type === "mention") return escapedMarkdown(`@${n.attrs.label}`);
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec((n as Text).text)!;
      const has = (mark: CommentMark) => n.marks?.some((m) => m.type === mark);
      const around = words ? `${has("bold") ? "**" : ""}${has("italic") ? "*" : ""}` : "";
      return before + around + escapedMarkdown(words) + [...around].toReversed().join("") + after;
    })
    .join("");
  // At the start of a line these would make a heading, a rule or a list of their own.
  return said
    .split("\n")
    .map((line) => line.trimStart().replace(/^(#|\+|-|=)/, "\\$1").replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2"))
    .join(`  \n${indent}`);
}

function blocksMarkdown(blocks: BlockNode[], indent = ""): string {
  return blocks
    .map((block) => {
      if (block.type === "paragraph") return inlineMarkdown(block.content ?? [], indent);
      return block.content
        .map((item, i) => {
          const sign = block.type === "bulletList" ? "- " : `${i + 1}. `;
          const inner = indent + " ".repeat(sign.length);
          return sign + blocksMarkdown(item.content, inner);
        })
        .join(`\n${indent}`);
    })
    .join(`\n\n${indent}`);
}

/**
 * A comment as the ERP is sent it, with the names its people have there. `before` goes in front,
 * for a comment by somebody the ERP does not know.
 */
export function commentForErp(doc: CommentDoc, nameOf: (id: string, label: string) => string, before = ""): { comment: string; format: "plain" | "markdown" } {
  const named: CommentDoc = {
    type: "doc",
    content: JSON.parse(JSON.stringify(doc.content), (_, v) => (v?.type === "mention" ? { ...v, attrs: { ...v.attrs, label: nameOf(v.attrs.id, v.attrs.label) } } : v)),
  };
  const plain = before + lineText(named);
  // The ERP's Markdown would add the mention of a name like O'Brien a second time, and eat "once = 2".
  const names = mentionedIds(doc).map((id) => nameOf(id, ""));
  if (names.some((name) => /['"&<>]/.test(name)) || /\son\w+\s*=/i.test(plain)) return { comment: plain, format: "plain" };
  const blocks = shaped(named.content);
  const lead = before ? escapedMarkdown(before.trim()) + (blocks[0]?.type === "paragraph" ? " " : "\n\n") : "";
  return { comment: lead + blocksMarkdown(blocks), format: "markdown" };
}
