// The answers to each client brief, as submitted. Every schema is strict: a key that
// is not listed is rejected. That is deliberate. The forms also ask for publishing
// account logins, date of birth and home address, which must never be stored here.
import { z } from "zod";

import {
  BOOK_CATEGORIES,
  BOOK_FORMATS,
  type BriefType,
  COVER_STYLES,
  COVER_TRIM_SIZES,
  EDITING_TYPES,
  FORMATTING_FORM_PLATFORMS,
  FORMATTING_TRIM_SIZES,
  ILLUSTRATION_SIZES,
  PUBLISHING_PLATFORMS,
} from "../lib/intake";

const text = z.string().trim().min(1).max(5000, "An answer is too long");
const short = z.string().trim().min(1).max(300, "An answer is too long");
const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));

/** A list of choices, without repeats. */
export const choices = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .array(z.enum(values))
    .min(1)
    .refine((list) => new Set(list).size === list.length, "A choice is repeated");

export const keywords = z.array(short).min(1).max(30, "Too many keywords");

const editing = z
  .strictObject({
    authorName: short,
    contactEmail: email,
    bookDescription: text,
    wordCount: z.number().int().positive().max(2_000_000),
    serviceTypes: choices(EDITING_TYPES),
    serviceTypesOther: short,
    deadline: short,
    previouslyEdited: short,
    focusAreas: text,
    wantsContentFeedback: short,
    additionalRequirements: text,
    majorPlotPoints: text,
    contentWarnings: text,
    characterNotes: text,
    styleGuide: short,
    areasToEdit: text,
  })
  .partial();

const cover = z
  .strictObject({
    title: short,
    subtitle: short,
    authorName: short,
    contactEmail: email,
    category: z.enum(["fiction", "non_fiction"]),
    isbnAnswer: short,
    trimSizes: choices(COVER_TRIM_SIZES),
    concept: text,
    backCoverText: text,
    aboutBook: text,
    keywords,
    styleCategory: z.enum(COVER_STYLES),
    styleOther: short,
  })
  .partial();

const formatting = z
  .strictObject({
    title: short,
    subtitle: short,
    authorName: short,
    contactEmail: email,
    contributors: text,
    platforms: choices(FORMATTING_FORM_PLATFORMS),
    formats: choices(BOOK_FORMATS),
    trimSizes: choices(FORMATTING_TRIM_SIZES),
    trimSizeOther: short,
    formattingInstructions: text,
    // Only whether accounts exist, and where. Never a login.
    hasPublishingAccount: z.boolean(),
    existingAccountPlatforms: choices(PUBLISHING_PLATFORMS),
    bookDescription: text,
    ownsPublishingRights: z.boolean(),
    category: z.enum(BOOK_CATEGORIES),
    keywords,
    isbnEbook: short,
    isbnPaperback: short,
    isbnHardcover: short,
    imprintName: short,
    ebookPrice: short,
    printPrice: short,
    // The form's category dropdown options were not captured, so these are free text.
    publishingCategories: z.array(short).min(1).max(3, "At most three categories"),
    specialElements: text,
    spacingPreferences: text,
    citationNeeds: text,
    designElements: text,
    imagePlacement: text,
    footnoteNeeds: text,
    fontPreferences: text,
    colorOrBlackAndWhite: text,
    manuscriptFinalized: text,
  })
  .partial();

const illustration = z
  .strictObject({
    contactEmail: email,
    title: short,
    authorName: short,
    sizes: choices(ILLUSTRATION_SIZES),
    concept: text,
    keywords,
    // The form's style dropdown options were not captured, so this is free text.
    styleCategory: short,
  })
  .partial();

export const BRIEF_ANSWERS = {
  editing_proofreading: editing,
  formatting_publishing: formatting,
  cover_design: cover,
  illustration,
} satisfies Record<BriefType, z.ZodType>;

export type BriefAnswers = { [T in BriefType]: z.output<(typeof BRIEF_ANSWERS)[T]> };

/**
 * What a brief needs before it can be accepted: the fields each form marks as
 * required, apart from the cover subtitle, which its own label calls optional.
 */
export const REQUIRED_ANSWERS: { [T in BriefType]: readonly (keyof BriefAnswers[T] & string)[] } = {
  editing_proofreading: [
    "authorName",
    "wordCount",
    "serviceTypes",
    "deadline",
    "previouslyEdited",
    "focusAreas",
    "additionalRequirements",
    "styleGuide",
    "areasToEdit",
  ],
  formatting_publishing: [
    "title",
    "authorName",
    "contactEmail",
    "contributors",
    "platforms",
    "formats",
    "trimSizes",
    "category",
    "keywords",
    "ebookPrice",
    "printPrice",
    "publishingCategories",
  ],
  cover_design: [
    "authorName",
    "contactEmail",
    "category",
    "isbnAnswer",
    "concept",
    "aboutBook",
    "keywords",
    "styleCategory",
  ],
  illustration: ["contactEmail", "title", "authorName", "sizes", "concept", "styleCategory"],
};
