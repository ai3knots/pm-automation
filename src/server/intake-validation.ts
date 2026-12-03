import { z } from "zod";

import { PLAN_CODES, PURCHASE_STATUSES } from "../lib/catalog";
import { REVISION_POLICIES } from "../lib/domain";
import {
  BOOK_CATEGORIES,
  BOOK_FORMATS,
  BRIEF_STATUSES,
  MANUSCRIPT_STATUSES,
  PUBLISHING_PLATFORMS,
  TRIM_SIZES,
} from "../lib/intake";
import { choices, keywords } from "./brief-schemas";
import { optionalDate, optionalTextUpTo } from "./validation";

const text = optionalTextUpTo(300);
const longText = optionalTextUpTo(5000);
const cents = z
  .number("Price must be a number")
  .int("Price must be in whole cents")
  .min(0, "Price cannot be negative")
  .max(100_000_000, "Price is too large")
  .nullable()
  .optional();

// Left out means "do not change". Null means "no value".
export const bookDetailsUpdate = z
  .strictObject({
    subtitle: text,
    authorName: text,
    contributors: longText,
    category: z.enum(BOOK_CATEGORIES).nullable(),
    description: longText,
    keywords: keywords.nullable(),
    publishingCategories: z.array(z.string().trim().min(1).max(300)).min(1).max(3).nullable(),
    formats: choices(BOOK_FORMATS).nullable(),
    platforms: choices(PUBLISHING_PLATFORMS).nullable(),
    trimSizes: choices(TRIM_SIZES).nullable(),
    trimSizeOther: text,
    isbnEbook: text,
    isbnPaperback: text,
    isbnHardcover: text,
    imprintName: text,
    ebookPriceCents: cents,
    paperbackPriceCents: cents,
    hardcoverPriceCents: cents,
    ownsPublishingRights: z.boolean().nullable(),
  })
  .partial();

/** `answers` is checked against the brief's own schema, and replaces what was there. */
export const briefSave = z.strictObject({
  status: z.enum(BRIEF_STATUSES).optional(),
  sentOn: optionalDate,
  submittedOn: optionalDate,
  answers: z.unknown().optional(),
});

export const planAdd = z.strictObject({
  planCode: z.enum(PLAN_CODES, "Choose a plan"),
  agreedPriceCents: cents,
  startsOn: optionalDate,
  includedWithId: z.uuid().optional(),
  /** Why a purchase is being recorded while offering services is on hold for this client. */
  blockedReason: optionalTextUpTo(1000),
});

export const planUpdate = z
  .strictObject({
    agreedPriceCents: cents,
    startsOn: optionalDate,
    endsOn: optionalDate,
    revisionPolicy: z.enum(REVISION_POLICIES).nullable(),
    revisionRounds: z.number().int().min(0).max(99).nullable(),
    status: z.enum(PURCHASE_STATUSES),
  })
  .partial();

const list = z
  .array(z.string().trim().min(1).max(1000, "An item is too long"))
  .max(50, "Too many items")
  .nullable();

/** The whole set of cleared promises: anything left out is no longer cleared. */
export const spokenPromisesApproval = z.strictObject({
  promises: z.array(z.string().trim().min(1).max(1000)).max(50),
});

export const handoffUpdate = z
  .strictObject({
    manuscriptStatus: z.enum(MANUSCRIPT_STATUSES).nullable(),
    manuscriptWordCount: z.number().int().min(0).max(2_000_000).nullable(),
    manuscriptNotes: longText,
    clientExpectations: longText,
    promises: list,
    futureRequirements: list,
    welcomeCallAt: z.iso
      .datetime({ offset: true, error: "Enter a valid date and time" })
      .transform((value) => new Date(value))
      .nullable(),
  })
  .partial();
