import { z } from "zod";

import { PLAN_CATEGORIES, PLAN_CODES } from "../lib/catalog";
import { MANUSCRIPT_STATUSES } from "../lib/intake";
import { LEAD_CHANNELS, LEAD_STAGES } from "../lib/leads";
import { optionalDate, optionalTextUpTo } from "./validation";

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

const nonNegCents = z
  .number("Amount must be a number")
  .int("Amount must be in whole cents")
  .min(0, "Amount cannot be negative")
  .max(1_000_000_000, "Amount is too large");

const positiveCents = z
  .number("Amount must be a number")
  .int("Amount must be in whole cents")
  .min(1, "Amount must be at least 1 cent")
  .max(1_000_000_000, "Amount is too large");

const optionalIsoDateTime = z
  .union([
    z.iso.datetime({ offset: true, error: "Enter a valid date and time" }).transform((v) => new Date(v)),
    z.literal("").transform(() => null),
    z.null(),
  ])
  .optional();

// ---------------------------------------------------------------------------
// Brands, Lead Sources, Payment Modes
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

export const leadSourceCreate = z.strictObject({
  slug,
  name: requiredName("Source name"),
  channel: z.enum(LEAD_CHANNELS),
  isActive: z.boolean().optional(),
});
export const leadSourceUpdate = leadSourceCreate.partial();

export const PROCESSOR_TYPES = ["card", "bank_transfer", "wallet", "check", "other"] as const;

export const paymentModeCreate = z.strictObject({
  slug,
  name: requiredName("Payment mode name"),
  processorType: z.enum(PROCESSOR_TYPES),
  brandId: optionalId,
  defaultFeeBps: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
});
export const paymentModeUpdate = paymentModeCreate.partial();

// ---------------------------------------------------------------------------
// Leads Funnel, Notes, Claim / Release
// ---------------------------------------------------------------------------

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

export const leadReleaseSchema = z.strictObject({
  reason: optionalTextUpTo(500),
});

// ---------------------------------------------------------------------------
// Deals & Deal Items
// ---------------------------------------------------------------------------

export const DEAL_KINDS = ["front_sale", "upsell", "renewal"] as const;

export const dealItemInput = z.strictObject({
  planCode: z.enum(PLAN_CODES).nullable().optional(),
  name: z.string().trim().min(1, "Item name is required").max(200).optional(),
  category: z.enum(PLAN_CATEGORIES).optional(),
  unitPriceCents: nonNegCents,
  quantity: z.number().int().min(1).max(100).default(1),
  inclusions: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  startsOn: optionalDate,
  complimentaryOfIndex: z.number().int().min(0).max(50).optional(),
});

export const onboardingDraftSchema = z
  .strictObject({
    bookTitle: z.string().trim().max(200).optional(),
    genre: z.string().trim().max(200).optional(),
    manuscriptStatus: z.enum(MANUSCRIPT_STATUSES).optional(),
    manuscriptWordCount: z.number().int().min(0).max(2_000_000).nullable().optional(),
    manuscriptNotes: optionalTextUpTo(5000),
    clientExpectations: optionalTextUpTo(5000),
    promises: z.array(z.string().trim().min(1).max(1000)).max(50).optional(),
    futureRequirements: z.array(z.string().trim().min(1).max(1000)).max(50).optional(),
    welcomeCallAt: z.string().trim().max(64).nullable().optional(),
    // Checked in full when the handoff is saved at provisioning.
    handoff: z.record(z.string(), z.unknown()).optional(),
  })
  .nullable()
  .optional();

export const dealCreate = z.strictObject({
  clientId: z.uuid("Choose a client"),
  projectId: optionalId,
  brandId: z.uuid("Choose a brand"),
  kind: z.enum(DEAL_KINDS).default("front_sale"),
  title: requiredName("Deal title"),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code")
    .default("USD"),
  discountCents: nonNegCents.default(0),
  discountReason: optionalTextUpTo(500),
  primarySellerId: z.uuid().optional(),
  closedAt: optionalIsoDateTime,
  assignedPmId: optionalId,
  assignedAmId: optionalId,
  onboardingDraft: onboardingDraftSchema,
  pitchBlockOverrideReason: optionalTextUpTo(1000),
  notes: optionalTextUpTo(4000),
  items: z.array(dealItemInput).min(1, "Add at least one line item").max(50),
});

export const dealAmend = z
  .strictObject({
    title: requiredName("Deal title"),
    discountCents: nonNegCents,
    discountReason: optionalTextUpTo(500),
    notes: optionalTextUpTo(4000),
    status: z.enum(["draft", "closed_won", "cancelled", "void"]),
    assignedPmId: optionalId,
    assignedAmId: optionalId,
    onboardingDraft: onboardingDraftSchema,
    items: z.array(dealItemInput).min(1).max(50),
    reason: z.string().trim().min(1, "Amendment reason is required").max(1000),
  })
  .partial()
  .extend({
    reason: z.string().trim().min(1, "Amendment reason is required").max(1000),
  });

export const dealProvision = z.strictObject({
  bookTitle: requiredName("Book title").optional(),
  genre: optionalTextUpTo(200),
  pmId: optionalId,
  amId: optionalId,
  additionalAmIds: z.array(z.uuid()).max(10).optional(),
  startDate: optionalDate,
  clientTargetDate: optionalDate,
  clientTargetReason: optionalTextUpTo(120),
  description: optionalTextUpTo(4000),
  standardWork: z.boolean().default(true),
});

// ---------------------------------------------------------------------------
// Payments & Splits
// ---------------------------------------------------------------------------

export const PAYMENT_KINDS = [
  "front_sale",
  "upsell",
  "installment_scheduled",
  "refund",
  "chargeback",
  "expense",
] as const;

export const SPLIT_ROLES = [
  "front_seller",
  "closer",
  "upseller",
  "pm",
  "am",
  "head_override",
] as const;

export const PAYMENT_DOC_TYPES = [
  "invoice",
  "contract",
  "receipt",
  "refund_proof",
  "chargeback_evidence",
  "other",
] as const;

export const paymentSplitInput = z.strictObject({
  staffId: z.uuid("Choose a staff member"),
  roleAtSale: z.enum(SPLIT_ROLES),
  shareBps: z.number().int().min(1).max(10_000),
});

export const paymentRecord = z.strictObject({
  dealId: z.uuid("Choose a deal"),
  kind: z.enum(PAYMENT_KINDS),
  amountCents: positiveCents,
  processorFeeCents: nonNegCents.default(0),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .default("USD"),
  paymentModeId: optionalId,
  externalRef: optionalTextUpTo(200),
  occurredAt: optionalIsoDateTime,
  dueDate: optionalDate,
  fulfillsPaymentId: optionalId,
  reversesPaymentId: optionalId,
  notes: optionalTextUpTo(2000),
  idempotencyKey: optionalTextUpTo(200),
  splits: z.array(paymentSplitInput).max(20).optional(),
});

export const paymentDecide = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  decisionNote: optionalTextUpTo(1000),
});

// ---------------------------------------------------------------------------
// Sales Targets & Saved Grid Views
// ---------------------------------------------------------------------------

export const TARGET_SCOPES = ["individual", "team", "brand", "company"] as const;
export const SALES_TEAMS = ["front_sales", "upsales"] as const;
export const TARGET_METRICS = ["net_cash_collected", "gross_closed_deals", "deal_count"] as const;

export const salesTargetCreate = z.strictObject({
  scope: z.enum(TARGET_SCOPES),
  staffId: optionalId,
  team: z.enum(SALES_TEAMS).nullable().optional(),
  brandId: optionalId,
  metric: z.enum(TARGET_METRICS).default("net_cash_collected"),
  periodStart: z.iso.date("Enter a valid start date"),
  periodEnd: z.iso.date("Enter a valid end date"),
  targetValue: nonNegCents,
});

export const salesTargetUpdate = salesTargetCreate.partial();

export const GRID_NAMES = ["leads", "deals", "payments", "projects"] as const;

export const gridViewCreate = z.strictObject({
  grid: z.enum(GRID_NAMES),
  name: requiredName("View name"),
  isShared: z.boolean().default(false),
  filters: z.record(z.string(), z.unknown()).default({}),
  columns: z.array(z.string().trim().min(1).max(100)).max(100).nullable().optional(),
});

export const gridViewUpdate = gridViewCreate.omit({ grid: true }).partial();
