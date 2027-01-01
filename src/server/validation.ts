import { z } from "zod";

import {
  CLIENT_WORK_TYPES,
  LOGGABLE_KINDS,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  MIN_PASSWORD_LENGTH,
  PROJECT_COLORS,
  PROJECT_ICONS,
  PROJECT_STAGES,
  PROJECT_STATES,
  STAFF_ROLES,
  uniqueTags,
} from "../lib/domain";
import { AGENT_FLOWS, DISCOVERY_KINDS, DISCOVERY_TOPICS } from "../lib/agent";
import { CHECKPOINTS, CONCERN_SEVERITIES, CONCERN_STATUSES, HEALTH_RATINGS } from "../lib/health";
import { DEPARTMENTS } from "../lib/roles";
import { TASK_PRIORITIES, TASK_STAGES } from "../lib/task-board";
import { AppError } from "./errors";

const requiredText = (label: string) =>
  z.string().trim().min(1, `${label} is required`).max(200, `${label} is too long`);

// Left out means "do not change". Empty or null means "no value".
export const optionalTextUpTo = (length: number) =>
  z
    .string()
    .trim()
    .max(length, "Text is too long")
    .nullable()
    .transform((value) => value || null)
    .optional();
const optionalText = optionalTextUpTo(200);

const optionalId = z.uuid().nullable().optional();

export const optionalDate = z
  .union([z.iso.date("Enter a valid date"), z.literal("").transform(() => null), z.null()])
  .optional();

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));

// Allows for a little difference between the browser's clock and the server's.
const CLOCK_SKEW_MS = 5 * 60 * 1000;
/** When something happened: never in the future. */
const pastTime = z.iso
  .datetime({ offset: true, error: "Enter a valid date and time" })
  .transform((value) => new Date(value))
  .refine((date) => date.getTime() <= Date.now() + CLOCK_SKEW_MS, "That time is in the future");

const leadFields = {
  name: requiredText("Name"),
  email: z
    .union([email, z.literal("").transform(() => null), z.null()])
    .optional(),
  phone: optionalText,
  preferredChannel: optionalText,
  timeZone: optionalText,
  notes: optionalTextUpTo(4000),
  ownerId: z.union([z.uuid(), z.literal("").transform(() => null), z.null()]).optional(),
};
export const leadUpdate = z.strictObject(leadFields).partial();

const projectFields = {
  bookTitle: requiredText("Book title"),
  genre: optionalText,
  package: optionalText,
  platforms: optionalText,
  inclusions: optionalTextUpTo(1000),
  pmId: optionalId,
  amId: optionalId,
  additionalAmIds: z.array(z.uuid()).max(10, "That is too many account managers").optional(),
  stage: z.enum(PROJECT_STAGES).optional(),
  state: z.enum(PROJECT_STATES).optional(),
  icon: z.enum(PROJECT_ICONS).optional(),
  color: z.enum(PROJECT_COLORS).optional(),
  startDate: optionalDate,
  endDate: optionalDate,
  clientTargetDate: optionalDate,
  clientTargetReason: optionalTextUpTo(120),
  description: optionalTextUpTo(4000),
  tags: z
    .array(
      z
        .string()
        .trim()
        .max(MAX_TAG_LENGTH, `A tag can be at most ${MAX_TAG_LENGTH} characters`)
        .refine((tag) => !tag.includes(","), "A tag cannot contain a comma"),
    )
    .transform(uniqueTags)
    .refine((tags) => tags.length <= MAX_TAGS, `At most ${MAX_TAGS} tags`)
    .optional(),
  budgetCents: z
    .number("Budget must be an amount")
    .int("Budget must be in whole cents")
    .min(0, "Budget cannot be negative")
    .max(1_000_000_000, "Budget is too large")
    .nullable()
    .optional(),
  estimatedHours: z
    .number("Estimated hours must be a number")
    .min(0, "Estimated hours cannot be negative")
    .max(99_999, "Estimated hours is too large")
    .multipleOf(0.25, "Give estimated hours in quarters of an hour")
    .nullable()
    .optional(),
};
export const projectCreate = z.strictObject({ clientId: z.uuid("Choose a client"), ...projectFields });
// A project cannot be moved to another client.
export const projectUpdate = z.strictObject(projectFields).partial();

const reason = (message: string) =>
  z.string(message).trim().min(1, message).max(2000, "Text is too long");

export const attachmentSentUpdate = z.strictObject({ sent: z.boolean() });

const people = z.array(z.uuid()).max(30, "That is too many people").optional();
const taskFields = {
  title: requiredText("Task name"),
  description: optionalTextUpTo(4000),
  estimatedHours: z
    .number("Estimated hours are required")
    .positive("Estimated hours must be more than zero")
    .max(9_999, "Estimated hours is too large")
    .multipleOf(0.25, "Give estimated hours in quarters of an hour"),
  priority: z.enum(TASK_PRIORITIES, "Choose a priority"),
  startDate: optionalDate,
  // The end date.
  dueDate: optionalDate,
  // Left out, the person adding the card owns it.
  ownerId: z.uuid("Choose an owner").optional(),
  relatedTaskId: optionalId,
  // The rest is for client work only. Giving a type makes the card client-facing.
  clientType: z.enum(CLIENT_WORK_TYPES, "Choose a type").optional(),
  clientNextStep: optionalText,
};
export const taskCreate = z.strictObject({ ...taskFields, memberIds: people });
export const taskUpdate = z
  .strictObject(taskFields)
  .partial()
  .extend({
    stage: z.enum(TASK_STAGES).optional(),
    // Said as additions and removals, so that one save cannot undo another's.
    addMemberIds: people,
    removeMemberIds: people,
  });

// What the comment holds is checked part by part by readCommentDoc.
export const commentCreate = z.strictObject({
  body: z.unknown(),
  parentId: z.uuid().nullable().optional(),
});
export const commentUpdate = z.strictObject({ body: z.unknown() });

export const interactionCreate = z.strictObject({
  kind: z.enum(LOGGABLE_KINDS, "Choose a kind"),
  occurredAt: pastTime.optional(),
  summary: z.string().trim().min(1, "Summary is required").max(2000, "Summary is too long"),
  // Internal unless explicitly marked.
  clientSafe: z.boolean().default(false),
  correctsEntryId: z.uuid().optional(),
});

const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(128, "Password is too long");

const staffRoleField = z.enum(STAFF_ROLES, "Choose a role");
const team = {
  department: z.enum(DEPARTMENTS, "Choose a department").nullable().optional(),
  reportsToId: optionalId,
};
export const staffCreate = z.strictObject({
  name: requiredText("Name"),
  email,
  role: staffRoleField,
  password,
  ...team,
});

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, result.error.issues[0].message);
  return result.data;
}

export function parseId(id: string) {
  if (!z.uuid().safeParse(id).success) throw new AppError(404, "Not found");
  return id;
}

export const concernCreate = z.strictObject({
  summary: reason("Say what the concern is"),
  severity: z.enum(CONCERN_SEVERITIES, "Say how serious it is"),
  // Left out means the project's PM.
  ownerId: optionalId,
});
// Either edit an open concern, resolve it, or reopen it.
export const concernUpdate = z
  .strictObject({
    summary: reason("Say what the concern is"),
    severity: z.enum(CONCERN_SEVERITIES, "Say how serious it is"),
    ownerId: z.uuid().nullable(),
    status: z.enum(CONCERN_STATUSES),
    resolution: reason("Say how it was resolved"),
  })
  .partial();
export const healthRecord = z.strictObject({
  rating: z.enum(HEALTH_RATINGS, "Choose a rating"),
  reason: reason("Say what the rating is based on"),
  checkpoint: z.enum(CHECKPOINTS).nullable().optional(),
});

export const flowSwitch = z.strictObject({ enabled: z.boolean() });
export const sessionStart = z.strictObject({
  projectId: z.uuid("Choose a project"),
  flow: z.enum(AGENT_FLOWS, "Choose a kind of call"),
});
export const sessionChange = z.strictObject({
  action: z.enum(["stop", "delete_transcript"]),
});
export const proposalDecision = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("approve"),
    /** What the person changed first, by part. Each part checks its own. */
    edits: z.record(z.string().max(40), z.string().max(10_000)).optional(),
  }),
  z.strictObject({
    decision: z.literal("reject"),
    reason: z.string().trim().max(300, "Keep the reason under 300 characters").optional(),
  }),
]);
export const doNotCallChange = z.strictObject({ on: z.boolean() });

const lines = z.array(z.string().trim().min(1).max(300)).max(20, "That is too many lines");
export const callPrepUpdate = z.strictObject({
  packageLines: lines,
  concernLines: lines,
  expectationLines: lines,
  tightDeadline: z.boolean(),
});
export const discoveryAdd = z.strictObject({
  kind: z.enum(DISCOVERY_KINDS, "Say whether it is an answer or an interest"),
  topic: z.enum(DISCOVERY_TOPICS, "Choose what it is about"),
  text: reason("Say what they told us"),
});

// An email a person sends the client from a book's page. Who it goes to comes from the
// client's record, never from here.
export const clientEmailSend = z.strictObject({
  subject: requiredText("Subject"),
  text: z.string().trim().min(1, "Write a message").max(10_000, "The message is too long"),
  attachmentIds: z.array(z.uuid()).max(10, "That is too many files").optional(),
});

// Placing mail that came in unmatched on the book it is about.
export const emailPlacement = z.strictObject({ projectId: z.uuid("Choose a book") });

// A call a person schedules for June. Left out, the window is the next business day.
export const callChange = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["release", "cancel"]) }),
  z.strictObject({
    action: z.literal("move"),
    earliestAt: z.iso.datetime({ offset: true, error: "Enter a valid start time" }),
    latestAt: z.iso.datetime({ offset: true, error: "Enter a valid end time" }),
  }),
]);

export const callSchedule = z
  .strictObject({
    flow: z.enum(AGENT_FLOWS, "Choose a kind of call"),
    earliestAt: z.iso.datetime({ offset: true, error: "Enter a valid start time" }).optional(),
    latestAt: z.iso.datetime({ offset: true, error: "Enter a valid end time" }).optional(),
    /** At once: on the worker's next round, whatever the hour. */
    soon: z.boolean().optional(),
  })
  .refine((v) => (v.earliestAt === undefined) === (v.latestAt === undefined), {
    message: "Give both a start and an end, or neither",
  });
