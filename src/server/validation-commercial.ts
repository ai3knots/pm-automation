import { z } from "zod";

import { LEAD_STAGES } from "../lib/leads";
import { optionalTextUpTo } from "./validation";

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Slug is required")
  .max(64, "Slug is too long")
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, "Slug must contain lowercase letters, numbers, dashes, or underscores");

const requiredName = (label = "Name") =>
  z.string().trim().min(1, `${label} is required`).max(200, `${label} is too long`);

const optionalId = z.uuid().nullable().optional();

const emailField = z
  .union([
    z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
    z.literal("").transform(() => null),
    z.null(),
  ])
  .optional();

const optionalIsoDateTime = z
  .union([
    z.iso.datetime({ offset: true, error: "Enter a valid date and time" }).transform((v) => new Date(v)),
    z.literal("").transform(() => null),
    z.null(),
  ])
  .optional();

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export const brandCreate = z.strictObject({
  slug,
  name: requiredName("Brand name"),
  domain: optionalTextUpTo(200),
  color: optionalTextUpTo(40),
  defaultMailAccountId: optionalId,
  emailSignature: optionalTextUpTo(4000),
  isActive: z.boolean().optional(),
});
export const brandUpdate = brandCreate.partial();

const leadCommercialFields = {
  name: requiredName("Name"),
  email: emailField,
  phone: optionalTextUpTo(200),
  preferredChannel: optionalTextUpTo(200),
  timeZone: optionalTextUpTo(200),
  notes: optionalTextUpTo(4000),
  ownerId: z.union([z.uuid(), z.literal("").transform(() => null), z.null()]).optional(),
  leadStage: z.enum(LEAD_STAGES).optional(),
  brandId: optionalId,
  sourceId: optionalId,
  gclid: optionalTextUpTo(300),
  keyword: optionalTextUpTo(300),
  campaign: optionalTextUpTo(300),
  utmSource: optionalTextUpTo(200),
  utmMedium: optionalTextUpTo(200),
  landingPage: optionalTextUpTo(1000),
  nextFollowUpAt: optionalIsoDateTime,
  lostReason: optionalTextUpTo(500),
};

export const leadCreateCommercial = z.strictObject({
  ...leadCommercialFields,
  paid: z.boolean().optional(),
});

export const leadUpdateCommercial = z.strictObject(leadCommercialFields).partial();

export const NOTE_CHANNELS = ["call", "email", "sms", "whatsapp", "note"] as const;

export const leadNoteCreate = z.strictObject({
  body: z.string().trim().min(1, "Note cannot be empty").max(5000, "Note is too long"),
  channel: z.enum(NOTE_CHANNELS).default("note"),
  nextFollowUpAt: optionalIsoDateTime,
});

export const leadNoteUpdate = z
  .strictObject({
    body: z.string().trim().min(1, "Note cannot be empty").max(5000, "Note is too long"),
    channel: z.enum(NOTE_CHANNELS),
    nextFollowUpAt: optionalIsoDateTime,
  })
  .partial();

export const GRID_NAMES = ["leads", "deals", "payments", "projects"] as const;

export const gridViewCreate = z.strictObject({
  grid: z.enum(GRID_NAMES),
  name: requiredName("View name"),
  isShared: z.boolean().default(false),
  filters: z.record(z.string(), z.unknown()).default({}),
  columns: z.array(z.string().trim().min(1).max(100)).max(100).nullable().optional(),
});

export const gridViewUpdate = gridViewCreate.omit({ grid: true }).partial();
