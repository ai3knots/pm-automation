import "server-only";

import { and, asc, eq } from "drizzle-orm";

import type { Db } from "@/db/client";
import { emailTemplates } from "@/db/schema";
import { SCREEN_REASON_LABELS, sensitiveIn } from "@/lib/screen";

import { AppError } from "./errors";
import { parseId } from "./validation";
import { emailTemplateCreate, emailTemplateUpdate, parseComms } from "./validation-comms";

export const ALLOWED_TEMPLATE_VARS = [
  "client_name",
  "client_email",
  "book_title",
  "brand_name",
  "sender_name",
  "sender_email",
  "deal_number",
  "project_stage",
] as const;

export type AllowedTemplateVar = (typeof ALLOWED_TEMPLATE_VARS)[number];
const ALLOWED_SET = new Set<string>(ALLOWED_TEMPLATE_VARS);
const VAR_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

export type EmailTemplateDto = {
  id: string;
  slug: string;
  name: string;
  category: string;
  brandId: string | null;
  subject: string;
  body: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

function toDto(row: typeof emailTemplates.$inferSelect): EmailTemplateDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    brandId: row.brandId,
    subject: row.subject,
    body: row.body,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Validates that all `{{variable}}` placeholders belong to the strict allowlist and contain no sensitive text. */
export function assertValidTemplateText(subject: string, body: string) {
  for (const text of [subject, body]) {
    for (const match of text.matchAll(VAR_PATTERN)) {
      const name = match[1];
      if (!ALLOWED_SET.has(name)) {
        throw new AppError(
          400,
          `Unknown template variable "{{${name}}}". Allowed: ${ALLOWED_TEMPLATE_VARS.join(", ")}`,
        );
      }
    }
  }
  const found = sensitiveIn(`${subject}\n${body}`);
  if (found.length > 0) {
    const named = found.map((r) => SCREEN_REASON_LABELS[r]).join(" and ");
    throw new AppError(400, `Template rejected: it reads like it contains ${named}`);
  }
}

/** Renders a template with strict allowlisted `{{variable}}` substitution and `sensitiveIn()` output guard. */
export function renderEmailTemplate(
  template: { subject: string; body: string },
  vars: Partial<Record<AllowedTemplateVar, string | null | undefined>>,
): { subject: string; body: string } {
  assertValidTemplateText(template.subject, template.body);
  const replaceVars = (text: string) =>
    text.replace(VAR_PATTERN, (_full, key: string) => {
      const value = vars[key as AllowedTemplateVar];
      return value ?? "";
    });

  const subject = replaceVars(template.subject).trim();
  const body = replaceVars(template.body).trim();
  const found = sensitiveIn(`${subject}\n${body}`);
  if (found.length > 0) {
    const named = found.map((r) => SCREEN_REASON_LABELS[r]).join(" and ");
    throw new AppError(400, `Rendered email rejected: it reads like it contains ${named}`);
  }
  return { subject, body };
}

export async function listEmailTemplates(
  db: Db,
  options: { brandId?: string | null; category?: string | null; activeOnly?: boolean } = {},
): Promise<EmailTemplateDto[]> {
  const rows = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        options.brandId ? eq(emailTemplates.brandId, parseId(options.brandId)) : undefined,
        options.category ? eq(emailTemplates.category, options.category) : undefined,
        options.activeOnly ? eq(emailTemplates.isActive, true) : undefined,
      ),
    )
    .orderBy(asc(emailTemplates.name));

  return rows.map(toDto);
}

export async function createEmailTemplate(db: Db, input: unknown): Promise<EmailTemplateDto> {
  const data = parseComms(emailTemplateCreate, input);
  assertValidTemplateText(data.subject, data.body);

  const [created] = await db
    .insert(emailTemplates)
    .values({
      slug: data.slug,
      name: data.name,
      category: data.category,
      brandId: data.brandId ?? null,
      subject: data.subject,
      body: data.body,
      isActive: data.isActive,
    })
    .returning();

  return toDto(created);
}

export async function updateEmailTemplate(
  db: Db,
  templateId: string,
  input: unknown,
): Promise<EmailTemplateDto> {
  const id = parseId(templateId);
  const data = parseComms(emailTemplateUpdate, input);

  const [existing] = await db.select().from(emailTemplates).where(eq(emailTemplates.id, id));
  if (!existing) throw new AppError(404, "Email template not found");

  const nextSubject = data.subject ?? existing.subject;
  const nextBody = data.body ?? existing.body;
  assertValidTemplateText(nextSubject, nextBody);

  const [updated] = await db
    .update(emailTemplates)
    .set({
      ...(data.slug !== undefined ? { slug: data.slug } : {}),
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.brandId !== undefined ? { brandId: data.brandId } : {}),
      ...(data.subject !== undefined ? { subject: data.subject } : {}),
      ...(data.body !== undefined ? { body: data.body } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      updatedAt: new Date(),
    })
    .where(eq(emailTemplates.id, id))
    .returning();

  return toDto(updated);
}

export async function deleteEmailTemplate(db: Db, templateId: string): Promise<{ id: string }> {
  const id = parseId(templateId);
  const [deleted] = await db
    .delete(emailTemplates)
    .where(eq(emailTemplates.id, id))
    .returning({ id: emailTemplates.id });
  if (!deleted) throw new AppError(404, "Email template not found");
  return deleted;
}
