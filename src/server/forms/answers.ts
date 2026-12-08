// Turns a form's answers, as the client typed them, into the brief's own fields.
// Pure. What cannot be read for certain is reported, never guessed.
import { BRIEF_FIELDS, type BriefField } from "../../lib/brief-fields";
import type { BriefType } from "../../lib/intake";
import { BRIEF_ANSWERS } from "../brief-schemas";

export type Answered = { question: string; values: string[] };

/** Letters and digits only, so punctuation and spacing on a form do not matter. */
const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** How each field's question begins on its form. A list is several questions. */
const QUESTIONS: Record<BriefType, Record<string, string | string[]>> = {
  editing_proofreading: {
    authorName: "Name of the Author",
    contactEmail: "Email Address",
    bookDescription: "Can you provide a brief description",
    wordCount: "What is the word count",
    serviceTypes: "What type of editing",
    deadline: "Do you have a specific deadline",
    previouslyEdited: "Have you edited the book",
    focusAreas: "Are there any specific areas or elements",
    wantsContentFeedback: "Would you like to receive suggestions",
    additionalRequirements: "Is there anything else",
    majorPlotPoints: "Are there any major plot points",
    contentWarnings: "Are there any trigger warnings",
    characterNotes: "Please provide the main character",
    styleGuide: "Which style guide",
    areasToEdit: "Do you have any specific areas",
  },
  cover_design: {
    title: "Do you have a specific title",
    subtitle: "Subtitle",
    authorName: "Name of the Author",
    contactEmail: "Email Address",
    category: "What is the Genre",
    isbnAnswer: "Do you have an ISBN",
    trimSizes: "Book Trim Size",
    concept: "Explain your book cover concept",
    backCoverText: "Provide the information for Back Cover",
    aboutBook: "What is your book about",
    keywords: "Keywords that define",
    styleCategory: "Select one of the style categor",
  },
  formatting_publishing: {
    title: "What is the title of the book",
    subtitle: "What is the subtitle",
    authorName: "What is the name of the author",
    contactEmail: "Email Address",
    contributors: "Any additional contributors",
    platforms: "Where do you want to Publish",
    formats: "Which formats",
    trimSizes: "Which trim size",
    formattingInstructions: "Any Additional Instructions",
    bookDescription: "Please provide the Book Description",
    ownsPublishingRights: "Do you own the copyright",
    category: "What is the Genre",
    keywords: "Please mention 7 or more keywords",
    isbnEbook: "ISBN eBook",
    isbnPaperback: "ISBN Paperback",
    isbnHardcover: "ISBN Hardcover",
    imprintName: "Imprint Name",
    ebookPrice: "At what price do you want to sell your eBook",
    printPrice: "At what price do you want to sell your print",
    publishingCategories: ["CATEGORY 1", "CATEGORY 2", "CATEGORY 3"],
    specialElements: "Are there any special elements",
    spacingPreferences: "Do you have any specific preferences or requirements",
    citationNeeds: "Will your book have any special formatting needs",
    designElements: "Are there any specific design elements",
    imagePlacement: "Do you have any specific instructions regarding the placement",
    footnoteNeeds: "Will your book include any special formatting for footnotes",
    fontPreferences: "Do you have any specific requirements for the font",
    colorOrBlackAndWhite: "Does your book have images or fonts",
    manuscriptFinalized: "Is your manuscript completely edited",
  },
  illustration: {
    contactEmail: "Email Address",
    title: "Title of the book",
    authorName: "Name of the author",
    sizes: "What is the size",
    concept: "Explain Illustration concept",
    keywords: "7 Keywords",
    styleCategory: "Select one of the style categor",
  },
};

export function answerTo(answers: Answered[], opening: string) {
  return answers.find((a) => bare(a.question).startsWith(bare(opening)))?.values ?? [];
}

/** "5.5\" × 8.5\" ..." to "5.5x8.5". */
function size(text: string) {
  const found = text.match(/(\d+(?:\.\d+)?)\D*?[×x]\D*?(\d+(?:\.\d+)?)/i);
  return found ? `${found[1]}x${found[2]}` : null;
}

/** The option a ticked choice means: its label, or its beginning. */
function option(field: BriefField, value: string) {
  const given = bare(value);
  // Longest first, so "Non-Fiction" is not taken for "Fiction".
  const options = [...(field.options ?? [])].sort((a, b) => b.label.length - a.label.length);
  return options.find((o) => {
    const label = bare(o.label.replace(/\(.*\)/, ""));
    return given.startsWith(label) || bare(o.value) === given;
  })?.value;
}

const EDITING_WORDS = [
  ["developmental", /develop/i],
  ["line", /\bline\b/i],
  ["copyediting", /copy/i],
  ["proofreading", /proof/i],
] as const;

/** A single plain number: "60,000 words" or "about 60k". A range is not one number. */
function count(text: string) {
  const found = [...text.replace(/(\d),(?=\d{3})/g, "$1").matchAll(/(\d+(?:\.\d+)?)\s*(k\b)?/gi)];
  if (found.length !== 1) return undefined;
  return Math.round(Number(found[0][1]) * (found[0][2] ? 1000 : 1));
}

/** The field values a question's answer gives. Undefined: could not be read. */
function read(type: BriefType, field: BriefField, values: string[]): Record<string, unknown> | undefined {
  const text = values.join("\n").trim();
  const only = <T>(list: T[]) => (list.length === 1 ? list[0] : undefined);
  const one = (value: unknown) => (value === undefined ? undefined : { [field.key]: value });

  if (field.key === "wordCount") return one(count(text));
  if (field.key === "serviceTypes") {
    const named = EDITING_WORDS.filter(([, pattern]) => pattern.test(text)).map(([value]) => value);
    return named.length > 0
      ? { serviceTypes: named }
      : { serviceTypes: ["other"], serviceTypesOther: text.slice(0, 300) };
  }
  if (field.key === "sizes" || field.key === "trimSizes") {
    const allowed = new Set(field.options?.map((o) => o.value));
    const sizes = new Set<string>();
    let other: string | undefined;
    for (const value of values) {
      const known = size(value);
      if (known && allowed.has(known)) sizes.add(known);
      else if (allowed.has("other")) {
        sizes.add("other");
        other = value;
      } else return undefined;
    }
    return { [field.key]: [...sizes], ...(other && { trimSizeOther: other.slice(0, 300) }) };
  }
  if (type === "cover_design" && field.key === "styleCategory") {
    const style = option(field, text);
    return style && style !== "other"
      ? { styleCategory: style }
      : { styleCategory: "other", styleOther: text.slice(0, 300) };
  }
  if (field.kind === "yesno") {
    const answer = only(values)?.trim().toLowerCase();
    return one(answer === "yes" ? true : answer === "no" ? false : undefined);
  }
  if (field.kind === "choice") {
    const ticked = only(values);
    return one(ticked === undefined ? undefined : option(field, ticked));
  }
  if (field.kind === "choices") {
    const ticked = values.map((value) => option(field, value));
    return ticked.every((t) => t !== undefined) ? one([...new Set(ticked)]) : undefined;
  }
  if (field.kind === "lines") {
    const separator = field.key === "keywords" ? /[\n,;]/ : /\n/;
    const lines = text.split(separator).map((line) => line.trim()).filter(Boolean);
    // The three category boxes each count, even if two name the same one.
    return one(field.key === "keywords" ? [...new Set(lines)] : lines);
  }
  return one(values.join(", ").trim());
}

/** The brief's fields as far as the form answers them, and the questions it could not read. */
export function briefAnswers(type: BriefType, answers: Answered[]) {
  const shape = BRIEF_ANSWERS[type].shape as Record<
    string,
    { safeParse(value: unknown): { success: boolean; data?: unknown } }
  >;
  const result: Record<string, unknown> = {};
  const unread: string[] = [];

  for (const field of BRIEF_FIELDS[type]) {
    const openings = QUESTIONS[type][field.key];
    if (!openings) continue;
    const values = [openings].flat().flatMap((opening) => answerTo(answers, opening));
    if (values.length === 0) continue;

    const read_ = read(type, field, values);
    let ok = read_ !== undefined;
    for (const [key, value] of Object.entries(read_ ?? {})) {
      const checked = shape[key].safeParse(value);
      if (checked.success) result[key] = checked.data;
      else ok = false;
    }
    if (!ok) unread.push(field.label);
  }
  return { answers: result, unread };
}
