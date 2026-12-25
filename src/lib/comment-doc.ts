// What a comment may contain. The editor writes this shape, the server accepts
// nothing else, and our own renderer draws it. No HTML is stored or shown.

export const COMMENT_MARKS = ["bold", "italic", "underline"] as const;
export type CommentMark = (typeof COMMENT_MARKS)[number];

export type InlineNode =
  | { type: "text"; text: string; marks?: { type: CommentMark }[] }
  | { type: "hardBreak" }
  | { type: "mention"; attrs: { id: string; label: string } };
export type ParagraphNode = { type: "paragraph"; content?: InlineNode[] };
export type ListNode = { type: "bulletList" | "orderedList"; content: ListItemNode[] };
export type ListItemNode = { type: "listItem"; content: BlockNode[] };
export type BlockNode = ParagraphNode | ListNode;
export type CommentDoc = { type: "doc"; content: BlockNode[] };
/** Task descriptions use the exact same safe AST, without @mention nodes. */
export type DescriptionDoc = CommentDoc;

export const MAX_COMMENT_CHARS = 5000;
export const MAX_MENTIONS = 20;
const MAX_NODES = 800;
export const MAX_LIST_DEPTH = 4;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class CommentDocError extends Error {}

const refuse = (message = "That comment could not be read"): never => {
  throw new CommentDocError(message);
};

type Loose = Record<string, unknown>;

function node(value: unknown, count: { nodes: number; chars: number }): Loose {
  if (typeof value !== "object" || value === null || Array.isArray(value)) refuse();
  if (++count.nodes > MAX_NODES) refuse("That comment is too long");
  return value as Loose;
}

const list = (value: unknown): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : refuse();

function inline(value: unknown, count: { nodes: number; chars: number }): InlineNode {
  const found = node(value, count);
  if (found.type === "hardBreak") return { type: "hardBreak" };
  if (found.type === "mention") {
    const attrs = (found.attrs ?? {}) as Loose;
    const { id, label } = attrs;
    if (typeof id !== "string" || !ID.test(id)) refuse("That mention could not be read");
    const name = typeof label === "string" ? label.slice(0, 200) : "";
    count.chars += name.length + 1;
    return { type: "mention", attrs: { id: (id as string).toLowerCase(), label: name } };
  }
  if (found.type !== "text" || typeof found.text !== "string" || found.text === "") refuse();
  const text = found.text as string;
  count.chars += text.length;
  const marks = list(found.marks).map((mark) => {
    const type = (mark as Loose | null)?.type;
    if (!COMMENT_MARKS.includes(type as CommentMark)) refuse("That formatting is not supported");
    return { type: type as CommentMark };
  });
  return { type: "text", text, ...(marks.length > 0 ? { marks } : {}) };
}

function block(value: unknown, count: { nodes: number; chars: number }, depth: number): BlockNode {
  const found = node(value, count);
  if (found.type === "paragraph") {
    const content = list(found.content).map((child) => inline(child, count));
    return { type: "paragraph", ...(content.length > 0 ? { content } : {}) };
  }
  if (found.type !== "bulletList" && found.type !== "orderedList") {
    refuse("That formatting is not supported");
  }
  if (depth >= MAX_LIST_DEPTH) refuse("Those lists are nested too deeply");
  const items = list(found.content).map((child): ListItemNode => {
    const item = node(child, count);
    if (item.type !== "listItem") refuse();
    const content = list(item.content).map((part) => block(part, count, depth + 1));
    if (content.length === 0) refuse();
    return { type: "listItem", content };
  });
  if (items.length === 0) refuse();
  return { type: found.type as ListNode["type"], content: items };
}

function walk(blocks: BlockNode[], visit: (node: InlineNode) => void) {
  for (const found of blocks) {
    if (found.type === "paragraph") found.content?.forEach(visit);
    else found.content.forEach((item) => walk(item.content, visit));
  }
}

const isBlank = (found: BlockNode) =>
  found.type === "paragraph" &&
  (found.content ?? []).every((n) => n.type === "hardBreak" || (n.type === "text" && !n.text.trim()));

/**
 * Rebuilds a comment from only the parts that are allowed, dropping blank lines
 * at either end. Throws if it holds anything else, is empty or is too long.
 */
export function readCommentDoc(input: unknown): CommentDoc {
  const count = { nodes: 0, chars: 0 };
  const root = node(input, count);
  if (root.type !== "doc") refuse();
  const content = list(root.content).map((child) => block(child, count, 0));
  while (content.length > 0 && isBlank(content[0])) content.shift();
  while (content.length > 0 && isBlank(content[content.length - 1])) content.pop();
  if (content.length === 0) refuse("Write something first");
  if (count.chars > MAX_COMMENT_CHARS) refuse("That comment is too long");
  const doc: CommentDoc = { type: "doc", content };
  if (mentionedIds(doc).length > MAX_MENTIONS) refuse("That is too many mentions");
  return doc;
}

/**
 * Rebuilds a task description doc, rejecting any @mention nodes.
 * Use `plainText(doc)` to extract its plain-text representation.
 */
export function readDescriptionDoc(input: unknown): DescriptionDoc {
  const doc = readCommentDoc(input);
  if (mentionedIds(doc).length > 0) {
    refuse("Mentions are not allowed in task descriptions");
  }
  return doc;
}

export function mentionedIds(doc: CommentDoc) {
  const ids = new Set<string>();
  walk(doc.content, (n) => n.type === "mention" && ids.add(n.attrs.id));
  return [...ids];
}

/** Gives every mention the name the person really has. */
export function nameMentions(doc: CommentDoc, names: Map<string, string>): CommentDoc {
  walk(doc.content, (n) => {
    if (n.type === "mention") n.attrs.label = names.get(n.attrs.id) ?? n.attrs.label;
  });
  return doc;
}

const said = (n: InlineNode) =>
  n.type === "text" ? n.text : n.type === "mention" ? `@${n.attrs.label}` : " ";

const lines = (blocks: BlockNode[]): string[] =>
  blocks.flatMap((found) =>
    found.type === "paragraph"
      ? [(found.content ?? []).map(said).join("")]
      : found.content.flatMap((item) => lines(item.content)),
  );

/** The words alone, for a short preview. */
export const plainText = (doc: CommentDoc) => lines(doc.content).join(" ").replace(/\s+/g, " ").trim();

/** The words with their lines kept, as plain text to send elsewhere. */
export const lineText = (doc: CommentDoc) => lines(doc.content).join("\n").trim();

/** A comment made of plain lines, one paragraph each. */
export const textComment = (...paragraphs: InlineNode[][]): CommentDoc => ({
  type: "doc",
  content: paragraphs.map((content) => ({ type: "paragraph", content })),
});
