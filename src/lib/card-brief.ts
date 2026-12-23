// What a client work card carries from the client's brief: which answers belong to which card,
// how they read in a description, and how a card's description keeps them up to date without
// touching what the PM wrote. Pure, so the card page and the server share it.
import { BRIEF_FIELDS, type BriefField } from "./brief-fields";
import { type BlockNode, type DescriptionDoc, type InlineNode, type ListNode, type ParagraphNode } from "./comment-doc";
import type { BriefType } from "./intake";
import { screenText } from "./screen";

/** The questions each kind of card draws on. Written-only answers (emails, ISBNs, prices, rights) never appear. */
export const CARD_BRIEF: Record<string, { brief: BriefType; keys: string[] }> = {
  cover: {
    brief: "cover_design",
    keys: [
      "title",
      "subtitle",
      "authorName",
      "category",
      "trimSizes",
      "concept",
      "styleCategory",
      "styleOther",
      "backCoverText",
      "aboutBook",
      "keywords",
    ],
  },
  illustrations: {
    brief: "illustration",
    keys: ["title", "authorName", "sizes", "concept", "styleCategory", "keywords"],
  },
  editorial_review: {
    brief: "editing_proofreading",
    keys: [
      "authorName",
      "bookDescription",
      "wordCount",
      "serviceTypes",
      "serviceTypesOther",
      "deadline",
      "previouslyEdited",
      "focusAreas",
      "wantsContentFeedback",
      "areasToEdit",
      "majorPlotPoints",
      "characterNotes",
      "contentWarnings",
      "styleGuide",
      "additionalRequirements",
    ],
  },
  proofreading: {
    brief: "editing_proofreading",
    keys: [
      "authorName",
      "wordCount",
      "serviceTypes",
      "serviceTypesOther",
      "deadline",
      "previouslyEdited",
      "focusAreas",
      "areasToEdit",
      "contentWarnings",
      "styleGuide",
      "additionalRequirements",
    ],
  },
  formatting: {
    brief: "formatting_publishing",
    keys: [
      "title",
      "subtitle",
      "authorName",
      "contributors",
      "formats",
      "trimSizes",
      "trimSizeOther",
      "formattingInstructions",
      "fontPreferences",
      "spacingPreferences",
      "colorOrBlackAndWhite",
      "designElements",
      "imagePlacement",
      "specialElements",
      "citationNeeds",
      "footnoteNeeds",
      "manuscriptFinalized",
    ],
  },
  publishing: {
    brief: "formatting_publishing",
    keys: [
      "title",
      "subtitle",
      "authorName",
      "contributors",
      "platforms",
      "formats",
      "category",
      "publishingCategories",
      "keywords",
      "imprintName",
      "bookDescription",
      "manuscriptFinalized",
    ],
  },
};

export const BRIEF_BLOCK_TITLE = "From the client's brief";
const SUMMARY_TITLE = "What matters most";
const FOOTER_START = "Kept up to date from the ";
/** A description holds at most 5,000 characters. The block stays well inside that, leaving room for the PM's own text. */
const BLOCK_BUDGET = 3200;
/** Long enough for a full paragraph: what is cut here never reaches the person doing the work. */
const VALUE_MAX = 1200;

export type BriefRow = { key: string; label: string; value: string };

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

function valueOf(field: BriefField, answer: unknown): string | null {
  if (answer === undefined || answer === null) return null;
  const label = (value: unknown) => field.options?.find((o) => o.value === value)?.label ?? String(value);
  let out: string;
  if (field.kind === "yesno") out = answer === true ? "Yes" : answer === false ? "No" : "";
  else if (Array.isArray(answer)) out = answer.map((v) => label(v)).join(field.kind === "lines" ? "; " : ", ");
  else if (field.kind === "choice") out = label(answer);
  else out = String(answer);
  out = out.replace(/\s+/g, " ").trim();
  return out === "" ? null : clip(out, VALUE_MAX);
}

/** The answers a card draws on, in the card's order. Unanswered, written-only and sensitive-looking answers are left out. */
export function briefRows(
  cardType: string | null,
  answers: Record<string, unknown> | null | undefined,
): BriefRow[] {
  const slice = cardType ? CARD_BRIEF[cardType] : undefined;
  if (!slice || !answers) return [];
  return readableRows(slice.brief, slice.keys, answers);
}

/** Every answer of one form that may be shown, but for the keys to skip. */
export const formRows = (brief: BriefType, answers: Record<string, unknown>, skip: string[] = []) =>
  readableRows(brief, BRIEF_FIELDS[brief].map((f) => f.key).filter((key) => !skip.includes(key)), answers);

function readableRows(brief: BriefType, keys: string[], answers: Record<string, unknown>): BriefRow[] {
  const fields = new Map(BRIEF_FIELDS[brief].map((f) => [f.key, f]));
  const rows: BriefRow[] = [];
  for (const key of keys) {
    const field = fields.get(key);
    if (!field || field.writtenOnly) continue;
    const value = valueOf(field, answers[key]);
    if (value === null || screenText(value).length > 0) continue;
    rows.push({ key, label: field.label, value });
  }
  return rows;
}

/** What changed between two readings of the same card's answers. */
export function diffRows(before: Record<string, string> | null | undefined, after: BriefRow[]) {
  const was = before ?? {};
  const now = new Map(after.map((r) => [r.key, r]));
  return {
    added: after.filter((r) => !(r.key in was)).map((r) => ({ label: r.label, value: r.value })),
    changed: after
      .filter((r) => r.key in was && was[r.key] !== r.value)
      .map((r) => ({ label: r.label, from: was[r.key], to: r.value })),
    removedKeys: Object.keys(was).filter((k) => !now.has(k)),
  };
}

export const rowsRecord = (rows: BriefRow[]) => Object.fromEntries(rows.map((r) => [r.key, r.value]));

const run = (value: string, bold = false, italic = false): InlineNode => ({
  type: "text",
  text: value,
  ...(bold || italic
    ? {
        marks: [
          ...(bold ? [{ type: "bold" as const }] : []),
          ...(italic ? [{ type: "italic" as const }] : []),
        ],
      }
    : {}),
});
const paragraph = (...content: InlineNode[]): ParagraphNode => ({ type: "paragraph", content });
const bullets = (items: InlineNode[][]): ListNode => ({
  type: "bulletList",
  content: items.map((content) => ({ type: "listItem" as const, content: [paragraph(...content)] })),
});

const firstNode = (block: BlockNode): InlineNode | undefined =>
  block.type === "paragraph" ? block.content?.[0] : undefined;
const isMarker = (block: BlockNode) => {
  const first = firstNode(block);
  return (
    first?.type === "text" && first.text === BRIEF_BLOCK_TITLE && !!first.marks?.some((m) => m.type === "bold")
  );
};
const isFooter = (block: BlockNode) => {
  const first = firstNode(block);
  return first?.type === "text" && first.text.startsWith(FOOTER_START);
};

/** The block as it reads on the card: what matters most when written, then the client's answers. */
export function buildBriefBlock(input: {
  formLabel: string;
  rows: BriefRow[];
  /** Lines the AI wrote, each tied to an answer. */
  summary?: string[];
  openQuestions?: string[];
  updatedOn: string;
}): BlockNode[] {
  const blocks: BlockNode[] = [paragraph(run(BRIEF_BLOCK_TITLE, true))];
  let used = BRIEF_BLOCK_TITLE.length + 160;
  const summary = (input.summary ?? []).filter((s) => s.trim() !== "");
  if (summary.length > 0) {
    blocks.push(paragraph(run(SUMMARY_TITLE, false, true)));
    blocks.push(bullets(summary.map((s) => [run(s)])));
    used += summary.reduce((n, s) => n + s.length, SUMMARY_TITLE.length);
  }
  const open = (input.openQuestions ?? []).filter((s) => s.trim() !== "");
  if (open.length > 0) {
    blocks.push(paragraph(run("Still to ask the client", false, true)));
    blocks.push(bullets(open.map((s) => [run(s)])));
    used += open.reduce((n, s) => n + s.length, 24);
  }
  const items: InlineNode[][] = [];
  for (const row of input.rows) {
    const size = row.label.length + row.value.length + 4;
    if (used + size > BLOCK_BUDGET) continue;
    used += size;
    items.push([run(`${row.label}: `, true), run(row.value)]);
  }
  if (items.length > 0) {
    blocks.push(paragraph(run("Their answers", false, true)));
    blocks.push(bullets(items));
  } else {
    blocks.push(paragraph(run("The client has not answered the questions for this work yet.")));
  }
  blocks.push(
    paragraph(run(`${FOOTER_START}${input.formLabel} form. Updated ${input.updatedOn}.`, false, true)),
  );
  return blocks;
}

/** Puts the block at the end of the description, or replaces the one already there. Everything the PM wrote stays. */
export function withBriefBlock(doc: DescriptionDoc | null | undefined, block: BlockNode[]): DescriptionDoc {
  const content = doc?.content ?? [];
  const start = content.findIndex(isMarker);
  if (start === -1) return { type: "doc", content: [...content, ...block] };
  let end = content.findIndex((b, i) => i > start && isFooter(b));
  // A block whose footer was deleted runs to the end, so a refresh never leaves two.
  if (end === -1) end = content.length - 1;
  return { type: "doc", content: [...content.slice(0, start), ...block, ...content.slice(end + 1)] };
}

/**
 * The description of a "Promised at sale" card: what was promised, and what else sales said
 * around it that the person doing the work should know. Lines that look sensitive are left out.
 */
export function promisedCard(input: {
  intro: string;
  targetDate?: string | null;
  flexibility?: string | null;
  extrasGiven?: string | null;
  requests?: string[] | null;
  notes?: string | null;
}): { description: string; descriptionDoc: DescriptionDoc } {
  const lines = [
    input.intro,
    input.targetDate ? `Their date: ${input.targetDate}${input.flexibility ? ` (${input.flexibility})` : ""}` : null,
    input.extrasGiven ? `Free items or discounts given: ${input.extrasGiven}` : null,
    input.requests && input.requests.length > 0 ? `They also asked for: ${input.requests.join("; ")}` : null,
    input.notes ? `Sales notes: ${input.notes}` : null,
  ]
    .filter((line): line is string => !!line && line.trim() !== "")
    .map((line) => clip(line.replace(/\s+/g, " ").trim(), 400))
    .filter((line, i) => i === 0 || screenText(line).length === 0);
  const descriptionDoc: DescriptionDoc = { type: "doc", content: lines.map((line) => paragraph(run(line))) };
  return { description: lines.join("\n"), descriptionDoc };
}
