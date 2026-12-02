import { z } from "zod";

import { MIN_PASSWORD_LENGTH, PROJECT_STAGES, PROJECT_STATES, STAFF_ROLES } from "../lib/domain";
import { AppError } from "./errors";

const requiredText = (label: string) =>
  z.string().trim().min(1, `${label} is required`).max(200, `${label} is too long`);

// Left out means "do not change". Empty or null means "no value".
const optionalText = z
  .string()
  .trim()
  .max(200, "Text is too long")
  .nullable()
  .transform((value) => value || null)
  .optional();

const optionalId = z.uuid().nullable().optional();

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));

export const clientCreate = z.strictObject({
  name: requiredText("Name"),
  email: z
    .union([email, z.literal("").transform(() => null), z.null()])
    .optional(),
  phone: optionalText,
  preferredChannel: optionalText,
  timeZone: optionalText,
});
export const clientUpdate = clientCreate.partial();

const projectFields = {
  bookTitle: requiredText("Book title"),
  genre: optionalText,
  package: optionalText,
  pmId: optionalId,
  amId: optionalId,
  stage: z.enum(PROJECT_STAGES).optional(),
  state: z.enum(PROJECT_STATES).optional(),
};
export const projectCreate = z.strictObject({ clientId: z.uuid("Choose a client"), ...projectFields });
// A project cannot be moved to another client.
export const projectUpdate = z.strictObject(projectFields).partial();

const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(128, "Password is too long");

export const staffCreate = z.strictObject({
  name: requiredText("Name"),
  email,
  role: z.enum(STAFF_ROLES),
  password,
});
export const staffUpdate = z
  .strictObject({
    name: requiredText("Name"),
    role: z.enum(STAFF_ROLES),
    isActive: z.boolean(),
    password,
  })
  .partial();

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, result.error.issues[0].message);
  return result.data;
}

export function parseId(id: string) {
  if (!z.uuid().safeParse(id).success) throw new AppError(404, "Not found");
  return id;
}
