// The questions on each brief, in form order. Drives the answer screens and decides
// what a brief needs before it can be accepted. A test keeps the keys in step with
// the validation in src/server/brief-schemas.ts.
import {
  BOOK_CATEGORIES,
  BOOK_CATEGORY_LABELS,
  BOOK_FORMATS,
  BOOK_FORMAT_LABELS,
  type BriefType,
  COVER_STYLES,
  COVER_STYLE_LABELS,
  COVER_TRIM_SIZES,
  EDITING_TYPES,
  EDITING_TYPE_LABELS,
  FORMATTING_FORM_PLATFORMS,
  FORMATTING_TRIM_SIZES,
  ILLUSTRATION_SIZES,
  ILLUSTRATION_SIZE_FORMATS,
  PUBLISHING_PLATFORMS,
  PUBLISHING_PLATFORM_LABELS,
  trimSizeLabel,
} from "./intake";

export type Option = { value: string; label: string };

export type BriefField = {
  key: string;
  label: string;
  /** "lines" is a list typed one per line. */
  kind: "text" | "long" | "email" | "number" | "choice" | "choices" | "yesno" | "lines";
  options?: Option[];
  /** Needed before the brief can be accepted. */
  required?: boolean;
  /** For a list: how many items make it a full answer. */
  atLeast?: number;
  /** Collected in writing only. A voice agent never asks it. */
  writtenOnly?: boolean;
};

/** Whether a question has its answer, in full where it asks for several. */
export function isAnswered(field: BriefField, answer: unknown) {
  if (answer === undefined) return false;
  return !field.atLeast || (Array.isArray(answer) && answer.length >= field.atLeast);
}

export const optionsFrom = <T extends string>(
  values: readonly T[],
  labels: Record<T, string> | ((value: T) => string),
): Option[] =>
  values.map((value) => ({
    value,
    label: typeof labels === "function" ? labels(value) : labels[value],
  }));

const field = (
  key: string,
  label: string,
  kind: BriefField["kind"] = "text",
  extra: Partial<BriefField> = {},
): BriefField => ({ key, label, kind, ...extra });

const need = { required: true };
// Spelled-out details, identifiers, prices, accounts and rights are too easy to mishear or
// too delicate to take on a call.
const written = { writtenOnly: true };
const needWritten = { ...need, ...written };
const categories = optionsFrom(BOOK_CATEGORIES, BOOK_CATEGORY_LABELS);

/** How each brief's questions are grouped on screen. Every question is in one group. */
export const BRIEF_SECTIONS: Record<BriefType, { title: string; keys: string[] }[]> = {
  editing_proofreading: [
    { title: "Author and book", keys: ["authorName", "contactEmail", "bookDescription", "wordCount"] },
    {
      title: "The editing wanted",
      keys: [
        "serviceTypes",
        "serviceTypesOther",
        "deadline",
        "previouslyEdited",
        "focusAreas",
        "wantsContentFeedback",
        "additionalRequirements",
      ],
    },
    {
      title: "The manuscript",
      keys: ["majorPlotPoints", "contentWarnings", "characterNotes", "styleGuide", "areasToEdit"],
    },
  ],
  formatting_publishing: [
    {
      title: "Author and book",
      keys: ["title", "subtitle", "authorName", "contactEmail", "contributors", "category", "bookDescription"],
    },
    {
      title: "Publishing",
      keys: [
        "platforms",
        "formats",
        "trimSizes",
        "trimSizeOther",
        "hasPublishingAccount",
        "existingAccountPlatforms",
        "ownsPublishingRights",
        "manuscriptFinalized",
      ],
    },
    {
      title: "The listing",
      keys: [
        "keywords",
        "publishingCategories",
        "isbnEbook",
        "isbnPaperback",
        "isbnHardcover",
        "imprintName",
        "ebookPrice",
        "printPrice",
      ],
    },
    {
      title: "Layout and design",
      keys: [
        "formattingInstructions",
        "specialElements",
        "spacingPreferences",
        "citationNeeds",
        "designElements",
        "imagePlacement",
        "footnoteNeeds",
        "fontPreferences",
        "colorOrBlackAndWhite",
      ],
    },
  ],
  cover_design: [
    {
      title: "Author and book",
      keys: ["title", "subtitle", "authorName", "contactEmail", "category", "isbnAnswer"],
    },
    { title: "The cover", keys: ["trimSizes", "concept", "backCoverText", "styleCategory", "styleOther"] },
    { title: "About the book", keys: ["aboutBook", "keywords"] },
  ],
  illustration: [
    { title: "Author and book", keys: ["contactEmail", "title", "authorName"] },
    { title: "The illustrations", keys: ["sizes", "concept", "keywords", "styleCategory"] },
  ],
};

export const BRIEF_FIELDS: Record<BriefType, BriefField[]> = {
  editing_proofreading: [
    field("authorName", "Name of the author", "text", need),
    field("contactEmail", "Email address", "email", written),
    field("bookDescription", "Brief description of the book", "long"),
    field("wordCount", "Word count", "number", need),
    field("serviceTypes", "Editing services wanted", "choices", {
      ...need,
      options: optionsFrom(EDITING_TYPES, EDITING_TYPE_LABELS),
    }),
    field("serviceTypesOther", "Other service"),
    field("deadline", "Deadline", "text", need),
    field("previouslyEdited", "Edited before?", "text", need),
    field("focusAreas", "Areas to pay close attention to", "long", need),
    field("wantsContentFeedback", "Wants suggestions on content?"),
    field("additionalRequirements", "Anything else about the services needed", "long", need),
    field("majorPlotPoints", "Major plot points", "long"),
    field("contentWarnings", "Trigger warnings or sections to avoid", "long"),
    field("characterNotes", "Main characters and other notes", "long"),
    field("styleGuide", "Style guide", "text", need),
    field("areasToEdit", "Specific areas to edit", "long", need),
  ],
  formatting_publishing: [
    field("title", "Title", "text", need),
    field("subtitle", "Subtitle"),
    field("authorName", "Name of the author", "text", need),
    field("contactEmail", "Email address", "email", needWritten),
    field("contributors", "Other contributors", "long", need),
    field("platforms", "Where to publish", "choices", {
      ...need,
      options: optionsFrom(FORMATTING_FORM_PLATFORMS, PUBLISHING_PLATFORM_LABELS),
    }),
    field("formats", "Formats", "choices", {
      ...need,
      options: optionsFrom(BOOK_FORMATS, BOOK_FORMAT_LABELS),
    }),
    field("trimSizes", "Trim sizes", "choices", {
      ...need,
      options: optionsFrom(FORMATTING_TRIM_SIZES, trimSizeLabel),
    }),
    field("trimSizeOther", "Other trim size"),
    field("formattingInstructions", "Additional formatting instructions", "long"),
    field("hasPublishingAccount", "Already has a publishing account?", "yesno", written),
    field("existingAccountPlatforms", "Platforms with an account (never the login)", "choices", {
      ...written,
      options: optionsFrom(PUBLISHING_PLATFORMS, PUBLISHING_PLATFORM_LABELS),
    }),
    field("bookDescription", "Book description to publish", "long"),
    field("ownsPublishingRights", "Owns copyright and publishing rights?", "yesno", written),
    field("category", "Fiction, non-fiction or children’s", "choice", {
      ...need,
      options: categories,
    }),
    field("keywords", "Keywords (7 or more, one per line)", "lines", need),
    field("isbnEbook", "ISBN: eBook", "text", written),
    field("isbnPaperback", "ISBN: paperback", "text", written),
    field("isbnHardcover", "ISBN: hardcover", "text", written),
    field("imprintName", "Imprint name"),
    field("ebookPrice", "eBook selling price", "text", needWritten),
    field("printPrice", "Print selling prices", "text", needWritten),
    field("publishingCategories", "Publishing categories (3, one per line)", "lines", {
      ...need,
      // The live form requires all three.
      atLeast: 3,
    }),
    field("specialElements", "Special elements such as tables or graphs", "long"),
    field("spacingPreferences", "Margins and spacing", "long"),
    field("citationNeeds", "Quotations, citations and references", "long"),
    field("designElements", "Design elements such as drop caps or fonts", "long"),
    field("imagePlacement", "Image placement", "long"),
    field("footnoteNeeds", "Footnotes, endnotes and glossary", "long"),
    field("fontPreferences", "Fonts and sizes", "long"),
    field("colorOrBlackAndWhite", "Color or black and white", "long"),
    field("manuscriptFinalized", "Is the manuscript fully edited and approved?", "long"),
  ],
  cover_design: [
    field("title", "Title"),
    field("subtitle", "Subtitle or tagline"),
    field("authorName", "Name of the author", "text", need),
    field("contactEmail", "Email address", "email", needWritten),
    field("category", "Fiction or non-fiction", "choice", {
      ...need,
      options: categories.filter((c) => c.value !== "childrens"),
    }),
    field("isbnAnswer", "Has an ISBN, or needs one?", "text", needWritten),
    field("trimSizes", "Trim size", "choices", {
      options: optionsFrom(COVER_TRIM_SIZES, trimSizeLabel),
    }),
    field("concept", "Cover concept to follow", "long", need),
    field("backCoverText", "Back cover information", "long"),
    field("aboutBook", "What the book is about", "long", need),
    field("keywords", "Keywords (7, one per line)", "lines", need),
    field("styleCategory", "Cover style", "choice", {
      ...need,
      options: optionsFrom(COVER_STYLES, COVER_STYLE_LABELS),
    }),
    field("styleOther", "Other style"),
  ],
  illustration: [
    field("contactEmail", "Email address", "email", needWritten),
    field("title", "Title of the book", "text", need),
    field("authorName", "Name of the author", "text", need),
    field("sizes", "Illustration size", "choices", {
      ...need,
      options: optionsFrom(
        ILLUSTRATION_SIZES,
        (size) => `${trimSizeLabel(size)} (${ILLUSTRATION_SIZE_FORMATS[size].join(" and ")})`,
      ),
    }),
    field("concept", "Illustration concept to follow", "long", need),
    field("keywords", "Keywords (7, one per line)", "lines"),
    field("styleCategory", "Style category", "text", need),
  ],
};
