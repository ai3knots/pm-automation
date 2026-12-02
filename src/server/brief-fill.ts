// Copies a brief's answers into the book details, so nothing is typed twice.
// Only empty details are filled. Disagreements are reported, never overwritten.
import { isDeepStrictEqual } from "node:util";

import { and, eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { briefs, projects } from "../db/schema";
import { BRIEF_FIELDS } from "../lib/brief-fields";
import type { StaffDto } from "../lib/domain";
import { BRIEF_TYPE_LABELS, BRIEF_TYPES, type BriefType } from "../lib/intake";
import type { BookDetailsDto, BriefFillDto } from "../lib/intake-types";
import { formatMoney, parseDollars } from "../lib/money";
import { getBookDetails, saveBookDetails } from "./book-details";
import { AppError } from "./errors";
import { requireProject } from "./timeline";

type Detail = keyof BookDetailsDto;

const LABELS: Partial<Record<Detail, string>> = {
  subtitle: "Subtitle",
  authorName: "Author or pen name",
  contributors: "Other contributors",
  category: "Category",
  description: "Book description",
  keywords: "Keywords",
  publishingCategories: "Publishing categories",
  formats: "Formats",
  platforms: "Target platforms",
  trimSizes: "Trim sizes",
  trimSizeOther: "Other trim size",
  isbnEbook: "ISBN: eBook",
  isbnPaperback: "ISBN: paperback",
  isbnHardcover: "ISBN: hardcover",
  imprintName: "Imprint name",
  ebookPriceCents: "eBook price",
  ownsPublishingRights: "Owns publishing rights",
};

const same = (...keys: Detail[]) => keys.map((key) => [key as string, key] as const);

// [answer on the brief, book detail]. Answers that mean something else are left out:
// an illustration's size and keywords describe the artwork, and the cover and
// editing briefs' summaries are not the description to be published.
const COPIES: Record<BriefType, readonly (readonly [string, Detail])[]> = {
  formatting_publishing: [
    ...same("subtitle", "authorName", "contributors", "category", "keywords"),
    ["bookDescription", "description"],
    ...same("publishingCategories", "formats", "platforms", "trimSizes", "trimSizeOther"),
    ...same("isbnEbook", "isbnPaperback", "isbnHardcover", "imprintName", "ownsPublishingRights"),
    ["ebookPrice", "ebookPriceCents"],
  ],
  cover_design: same("subtitle", "authorName", "category", "keywords", "trimSizes"),
  editing_proofreading: same("authorName"),
  illustration: same("authorName"),
};

const LIST_ORDER_IRRELEVANT: Detail[] = ["keywords", "formats", "platforms", "trimSizes"];

/** Whether two values say the same thing, ignoring case and, for some lists, order. */
function agrees(a: unknown, b: unknown, detail?: Detail) {
  if (detail && LIST_ORDER_IRRELEVANT.includes(detail)) {
    return isDeepStrictEqual(new Set(a as string[]), new Set(b as string[]));
  }
  if (typeof a === "string" && typeof b === "string") {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  return isDeepStrictEqual(a, b);
}

/** A value as a person would read it, using the brief's own choice labels. */
function show(type: BriefType, answerKey: string, detail: Detail, value: unknown) {
  if (detail === "ebookPriceCents") return formatMoney(value as number);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const options = [
    ...(BRIEF_FIELDS[type].find((f) => f.key === answerKey)?.options ?? []),
    // The book details may hold choices that this brief does not offer.
    ...BRIEF_FIELDS.formatting_publishing.flatMap((f) => (f.key === answerKey ? f.options ?? [] : [])),
  ];
  const label = (item: unknown) => options.find((o) => o.value === item)?.label ?? String(item);
  return Array.isArray(value) ? value.map(label).join(", ") : label(value);
}

function parseType(type: string): BriefType {
  if (!(BRIEF_TYPES as readonly string[]).includes(type)) throw new AppError(404, "Unknown brief");
  return type as BriefType;
}

async function plan(db: Db, projectId: string, briefName: string) {
  const type = parseType(briefName);
  const id = await requireProject(db, projectId);
  const [brief] = await db
    .select({ answers: briefs.answers })
    .from(briefs)
    .where(and(eq(briefs.projectId, id), eq(briefs.type, type)));
  const answers = brief?.answers ?? {};
  if (Object.keys(answers).length === 0) throw new AppError(400, "This brief has no answers yet");

  const [project] = await db
    .select({ title: projects.bookTitle })
    .from(projects)
    .where(eq(projects.id, id));
  const details = await getBookDetails(db, id);
  const result: BriefFillDto = { fill: [], differs: [], byHand: [] };
  const values: Record<string, unknown> = {};

  const title = answers.title as string | undefined;
  if (title && !agrees(title, project.title)) {
    result.differs.push({ label: "Title", recorded: project.title, brief: title });
  }

  for (const [answerKey, detail] of COPIES[type]) {
    let value = answers[answerKey];
    if (value === undefined) continue;
    const label = LABELS[detail]!;
    if (detail === "ebookPriceCents") {
      try {
        value = parseDollars(String(value));
      } catch {
        result.byHand.push({ label, brief: String(value), reason: "not a single dollar amount" });
        continue;
      }
    }
    const recorded = details?.[detail] ?? null;
    if (recorded === null) {
      values[detail] = value;
      result.fill.push({ field: detail, label, value: show(type, answerKey, detail, value) });
    } else if (!agrees(recorded, value, detail)) {
      result.differs.push({
        label,
        recorded: show(type, answerKey, detail, recorded),
        brief: show(type, answerKey, detail, value),
      });
    }
  }

  if (typeof answers.printPrice === "string") {
    result.byHand.push({
      label: "Print prices",
      brief: answers.printPrice,
      reason: "one answer covers paperback and hardcover",
    });
  }
  return { type, id, result, values };
}

export async function previewBriefFill(db: Db, projectId: string, type: string) {
  return (await plan(db, projectId, type)).result;
}

export async function fillFromBrief(db: Db, actor: StaffDto, projectId: string, briefName: string) {
  return db.transaction(async (tx) => {
    // Worked out again here, so a detail typed since the preview is not replaced.
    const { type, id, result, values } = await plan(tx, projectId, briefName);
    if (result.fill.length > 0) {
      await saveBookDetails(tx, actor, id, values, `filled from the ${BRIEF_TYPE_LABELS[type]}`);
    }
    return result;
  });
}
