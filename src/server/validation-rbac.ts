import { z } from "zod";

import { MIN_PASSWORD_LENGTH, STAFF_ROLES } from "../lib/domain";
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

export function parseRbac<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, result.error.issues[0].message);
  return result.data;
}
