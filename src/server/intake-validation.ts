import { z } from "zod";

import { PLAN_CODES, PURCHASE_STATUSES } from "../lib/catalog";
import {
  BOOK_CATEGORIES,
  BOOK_FORMATS,
  BRIEF_STATUSES,
  MANUSCRIPT_STATUSES,
  PUBLISHING_PLATFORMS,
  TRIM_SIZES,
} from "../lib/intake";
import {
  DATE_FLEXIBILITIES,
  INTEREST_LEVELS,
  PAYMENT_STATUSES,
  REVISION_TERMS,
  RISK_FLAGS,
  SALES_FORM_STATES,
  SALES_FORM_TYPES,
  WEEKDAYS,
} from "../lib/handoff";
import { SERVICES } from "../lib/agreed-services";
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

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).nullable();
const enumList = <T extends readonly [string, ...string[]]>(values: T) =>
  z.array(z.enum(values)).max(values.length).nullable();

export const handoffUpdate = z
  .strictObject({
    manuscriptStatus: z.enum(MANUSCRIPT_STATUSES).nullable(),
    manuscriptWordCount: z.number().int().min(0).max(2_000_000).nullable(),
    manuscriptNotes: longText,
    clientExpectations: longText,
    promises: list,
    // Kept for older records and the voice agent. The form no longer asks for them.
    futureRequirements: list,
    // Which brief forms front sales sent. Saved onto the briefs, not the handoff row.
    forms: z.partialRecord(z.enum(SALES_FORM_TYPES), z.enum(SALES_FORM_STATES)),
    targetDate: optionalDate,
    dateFlexibility: optionalEnum(DATE_FLEXIBILITIES),
    revisionTerms: optionalEnum(REVISION_TERMS),
    deliverablesPromised: list,
    extrasGiven: longText,
    addons: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(200),
          interest: z.enum(INTEREST_LEVELS),
        }),
      )
      .max(20, "Too many add-ons")
      .nullable(),
    paymentStatus: optionalEnum(PAYMENT_STATUSES),
    workMayStartUnpaid: z.boolean().nullable(),
    contactDays: enumList(WEEKDAYS),
    contactHours: optionalTextUpTo(200),
    language: optionalTextUpTo(100),
    riskFlags: enumList(RISK_FLAGS),
    needsSignoff: z.boolean().nullable(),
    signoffNote: longText,
  })
  .partial();

/** A PM sending the handoff back to sales. */
export const handoffReturn = z.strictObject({
  reason: z.string().trim().min(3, "Say what needs fixing").max(1000, "That is too long"),
});

/** What the client agreed to: the whole list as it should be, and why it changed. */
export const agreedSave = z.strictObject({
  services: z.array(z.enum(SERVICES)).max(SERVICES.length),
  platforms: z.array(z.enum(PUBLISHING_PLATFORMS)).max(PUBLISHING_PLATFORMS.length),
  items: z.array(z.string().trim().min(1).max(200, "Keep each item under 200 characters")).max(60),
  reason: z
    .string("Say why it changed")
    .trim()
    .min(3, "Say why it changed")
    .max(300, "Keep the reason under 300 characters"),
  /** For cards already started on a service taken off the list, by card. */
  startedCards: z.record(z.uuid(), z.enum(["cancel", "finish"])).default({}),
  /** The list this was made from, so that a change made meanwhile is never lost. */
  version: z.string().max(2000),
});

/** Accepting a handoff, with whatever is still to settle. */
export const handoffAccept = z.strictObject({
  openItems: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
});
