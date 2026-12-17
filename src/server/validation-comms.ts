import { z } from "zod";

import { AppError } from "./errors";

const uuid = z.uuid("Must be a valid UUID");

export function parseComms<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new AppError(400, first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input");
  }
  return result.data;
}

export const revenueAnalyticsQuery = z.strictObject({
  from: z.iso.date("Enter a valid start date").optional(),
  to: z.iso.date("Enter a valid end date").optional(),
  brandId: uuid.optional(),
  paymentModeId: uuid.optional(),
  kind: z.enum(["front_sale", "upsell"]).optional(),
  granularity: z.enum(["day", "week", "month"]).default("day"),
});

export const AUDIT_MODES = [
  "qa",
  "full_audit",
  "financial_audit",
  "promise_audit",
  "comms_audit",
] as const;

export const auditThreadCreate = z.strictObject({
  clientId: uuid,
  projectId: uuid.nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
});

export const auditMessageCreate = z.strictObject({
  message: z.string().trim().min(1, "Message is required").max(4000, "Message is too long"),
  mode: z.enum(AUDIT_MODES).default("qa"),
});

export const MAIL_ACCOUNT_PURPOSES = [
  "brand_shared",
  "pm_personal",
  "sales_personal",
  "support",
] as const;

export const MAIL_ACCOUNT_PROVIDERS = ["gmail_imap", "generic_imap"] as const;

export const mailAccountCreate = z.strictObject({
  address: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  displayName: z.string().trim().min(1, "Display name is required").max(120),
  purpose: z.enum(MAIL_ACCOUNT_PURPOSES),
  brandId: uuid.nullable().optional(),
  ownerStaffId: uuid.nullable().optional(),
  provider: z.enum(MAIL_ACCOUNT_PROVIDERS).default("gmail_imap"),
  imapHost: z.string().trim().min(1).max(200).default("imap.gmail.com"),
  imapPort: z.number().int().min(1).max(65535).default(993),
  smtpHost: z.string().trim().min(1).max(200).default("smtp.gmail.com"),
  smtpPort: z.number().int().min(1).max(65535).default(465),
  smtpSecure: z.boolean().default(true),
  trustedAuthHost: z.string().trim().min(1).max(200).default("mx.google.com"),
  username: z.string().trim().min(1, "Username is required").max(200),
  password: z.string().min(1, "Password or app password is required").max(500),
  canSend: z.boolean().default(true),
  canSync: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const mailAccountUpdate = z
  .strictObject({
    displayName: z.string().trim().min(1).max(120),
    purpose: z.enum(MAIL_ACCOUNT_PURPOSES),
    brandId: uuid.nullable(),
    ownerStaffId: uuid.nullable(),
    provider: z.enum(MAIL_ACCOUNT_PROVIDERS),
    imapHost: z.string().trim().min(1).max(200),
    imapPort: z.number().int().min(1).max(65535),
    smtpHost: z.string().trim().min(1).max(200),
    smtpPort: z.number().int().min(1).max(65535),
    smtpSecure: z.boolean(),
    trustedAuthHost: z.string().trim().min(1).max(200),
    username: z.string().trim().min(1).max(200),
    password: z.string().min(1).max(500),
    canSend: z.boolean(),
    canSync: z.boolean(),
    isDefault: z.boolean(),
    isActive: z.boolean(),
  })
  .partial();

export const emailTemplateCreate = z.strictObject({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{1,63}$/, "Slug must be lowercase letters, numbers, hyphens or underscores"),
  name: z.string().trim().min(1, "Name is required").max(120),
  category: z.string().trim().min(1).max(60).default("general"),
  brandId: uuid.nullable().optional(),
  subject: z.string().trim().min(1, "Subject is required").max(200),
  body: z.string().trim().min(1, "Body is required").max(10000),
  isActive: z.boolean().default(true),
});

export const emailTemplateUpdate = emailTemplateCreate.partial();

export const notificationsQuery = z.strictObject({
  unreadOnly: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
