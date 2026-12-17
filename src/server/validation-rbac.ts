import { z } from "zod";

import { MIN_PASSWORD_LENGTH, STAFF_ROLES } from "../lib/domain";
import { ACCESS_SCOPES, CAPABILITIES, CAPABILITY_META } from "../lib/rbac";
import { DEPARTMENTS } from "../lib/roles";
import { AppError } from "./errors";

const requiredText = (label: string, max = 200) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address"));

export const passwordField = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(128, "Password is too long");

const optionalUuid = z.uuid().nullable().optional();

const permissionsRecordSchema = z
  .record(z.string(), z.enum(ACCESS_SCOPES).nullable())
  .superRefine((obj, ctx) => {
    for (const [key, scope] of Object.entries(obj)) {
      if (!(CAPABILITIES as readonly string[]).includes(key)) {
        ctx.addIssue({
          code: "custom",
          message: `Unknown capability: ${key}`,
        });
        continue;
      }
      if (scope !== null) {
        const meta = CAPABILITY_META[key as (typeof CAPABILITIES)[number]];
        if (!meta.allowedScopes.includes(scope)) {
          ctx.addIssue({
            code: "custom",
            message: `Scope '${scope}' is not allowed for capability '${key}'`,
          });
        }
      }
    }
  });

export const roleTraitsSchema = z.strictObject({
  isSystemAdmin: z.boolean().default(false),
  canBePm: z.boolean().default(false),
  canBeAm: z.boolean().default(false),
  inProductionPool: z.boolean().default(false),
  bypassIpAllowlist: z.boolean().default(false),
});

export const staffCreateRbac = z.strictObject({
  name: requiredText("Name"),
  email: emailField,
  password: passwordField,
  role: z.enum(STAFF_ROLES).optional(),
  roleIds: z.array(z.uuid()).min(1, "Select at least one role").optional(),
  primaryRoleId: z.uuid().optional(),
  department: z.enum(DEPARTMENTS).nullable().optional(),
  managedDepartments: z.array(z.enum(DEPARTMENTS)).optional(),
  reportsToId: optionalUuid,
  secondaryManagerIds: z.array(z.uuid()).optional(),
  bypassIpAllowlist: z.boolean().optional(),
});

export const staffUpdateRbac = z
  .strictObject({
    name: requiredText("Name"),
    isActive: z.boolean(),
    password: passwordField,
    role: z.enum(STAFF_ROLES),
    roleIds: z.array(z.uuid()).min(1, "Select at least one role"),
    primaryRoleId: z.uuid(),
    department: z.enum(DEPARTMENTS).nullable(),
    managedDepartments: z.array(z.enum(DEPARTMENTS)),
    reportsToId: z.uuid().nullable(),
    secondaryManagerIds: z.array(z.uuid()),
    bypassIpAllowlist: z.boolean(),
  })
  .partial();

export const staffPasswordResetSchema = z.strictObject({
  password: passwordField,
});

export const orgChartUpdateSchema = z.strictObject({
  staffId: z.uuid("Invalid staff ID"),
  reportsToId: z.uuid("Invalid manager ID").nullable(),
  secondaryManagerIds: z.array(z.uuid("Invalid secondary manager ID")).optional(),
});

export const roleCreateSchema = z.strictObject({
  name: requiredText("Role name", 100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{1,58}$/, "Slug must be 2-60 lowercase letters, numbers, _ or -")
    .optional(),
  description: z
    .string()
    .trim()
    .max(300, "Description is too long")
    .nullable()
    .transform((v) => v || null)
    .optional(),
  traits: roleTraitsSchema.partial().optional(),
  permissions: permissionsRecordSchema.optional(),
  duplicateFromRoleId: z.uuid().optional(),
});

export const roleUpdateSchema = z
  .strictObject({
    name: requiredText("Role name", 100),
    description: z
      .string()
      .trim()
      .max(300, "Description is too long")
      .nullable()
      .transform((v) => v || null),
    traits: roleTraitsSchema.partial(),
    permissions: permissionsRecordSchema,
  })
  .partial();

export const ipAllowlistToggleSchema = z.strictObject({
  enabled: z.boolean(),
});

export const ipAllowlistCreateSchema = z.strictObject({
  label: requiredText("Label", 100),
  cidr: z.string().trim().min(3, "CIDR / IP address is required").max(64, "CIDR is too long"),
  isActive: z.boolean().optional(),
});

export const ipAllowlistUpdateSchema = z
  .strictObject({
    label: requiredText("Label", 100),
    cidr: z.string().trim().min(3, "CIDR / IP address is required").max(64, "CIDR is too long"),
    isActive: z.boolean(),
  })
  .partial();

export function parseRbac<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, result.error.issues[0].message);
  return result.data;
}
