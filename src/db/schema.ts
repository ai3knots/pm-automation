// The core record. Mirrors docs/step-1-record.md.
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  DELIVERABLE_STATUSES,
  DELIVERABLE_TYPES,
  PROJECT_STAGES,
  PROJECT_STATES,
  STAFF_ROLES,
  TASK_STATUSES,
  TIMELINE_KINDS,
  WAITING_ON,
} from "../lib/domain";

export const staffRole = pgEnum("staff_role", STAFF_ROLES);

export const projectStage = pgEnum("project_stage", PROJECT_STAGES);

export const projectState = pgEnum("project_state", PROJECT_STATES);

export const deliverableType = pgEnum("deliverable_type", DELIVERABLE_TYPES);

export const deliverableStatus = pgEnum("deliverable_status", DELIVERABLE_STATUSES);

export const waitingOn = pgEnum("waiting_on", WAITING_ON);

export const timelineKind = pgEnum("timeline_kind", TIMELINE_KINDS);

export const recorderType = pgEnum("recorder_type", ["staff", "system"]);

export const taskStatus = pgEnum("task_status", TASK_STATUSES);

/** One changed field, kept so an earlier value (such as a due date) is never lost. */
export type RecordChange = {
  entity: "project" | "deliverable" | "task";
  entityId: string;
  field: string;
  from: string | number | null;
  to: string | number | null;
};

const id = () => uuid("id").primaryKey().defaultRandom();

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const staffUsers = pgTable(
  "staff_users",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    role: staffRole("role").notNull(),
    // Staff are deactivated, never deleted, so history keeps its author.
    isActive: boolean("is_active").notNull().default(true),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_users_email_unique").on(sql`lower(${t.email})`)],
);

// Sign-in tables, in the shape the auth library (Better Auth) expects.
export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    ...timestamps,
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    // Password hash for email sign-in. The token columns are for later OAuth providers.
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    ...timestamps,
  },
  (t) => [
    index("accounts_user_idx").on(t.userId),
    uniqueIndex("accounts_provider_account_unique").on(t.providerId, t.accountId),
  ],
);

export const verifications = pgTable(
  "verifications",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const clients = pgTable("clients", {
  id: id(),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  preferredChannel: text("preferred_channel"),
  timeZone: text("time_zone"),
  ...timestamps,
});

export const projects = pgTable(
  "projects",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    bookTitle: text("book_title").notNull(),
    genre: text("genre"),
    package: text("package"),
    // Package inclusions. Null means not confirmed.
    revisionRounds: integer("revision_rounds"),
    platforms: text("platforms"),
    inclusions: text("inclusions"),
    pmId: uuid("pm_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    amId: uuid("am_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    stage: projectStage("stage").notNull().default("onboarding"),
    state: projectState("state").notNull().default("active"),
    ...timestamps,
  },
  (t) => [
    index("projects_client_idx").on(t.clientId),
    index("projects_pm_idx").on(t.pmId),
    index("projects_am_idx").on(t.amId),
    check("projects_revision_rounds_valid", sql`${t.revisionRounds} >= 0`),
  ],
);

export const deliverables = pgTable(
  "deliverables",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    type: deliverableType("type").notNull(),
    version: integer("version").notNull().default(1),
    status: deliverableStatus("status").notNull().default("not_started"),
    // No default: someone has to say who has the next move.
    waitingOn: waitingOn("waiting_on").notNull(),
    // Null means "not confirmed". Overdue is calculated, never stored.
    dueDate: date("due_date", { mode: "string" }),
    // Two separate fields, so internal notes are never read out to a client.
    clientNextStep: text("client_next_step"),
    internalNextStep: text("internal_next_step"),
    // Who follows up when the team has the next move. Null means the project's PM.
    ownerId: uuid("owner_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    waitingSince: date("waiting_since", { mode: "string" }),
    // Mistakes are archived rather than deleted, so the history still makes sense.
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("deliverables_project_idx").on(t.projectId),
    index("deliverables_owner_idx").on(t.ownerId),
    check("deliverables_version_positive", sql`${t.version} >= 1`),
  ],
);

// Internal work for staff. Never part of project status.
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    assigneeId: uuid("assignee_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    dueDate: date("due_date", { mode: "string" }),
    status: taskStatus("status").notNull().default("open"),
    ...timestamps,
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    index("tasks_assignee_status_idx").on(t.assigneeId, t.status),
  ],
);

// Append-only: a database trigger (see drizzle/ migrations) rejects update, delete and truncate.
export const timelineEntries = pgTable(
  "timeline_entries",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    recordedByType: recorderType("recorded_by_type").notNull(),
    recordedByStaffId: uuid("recorded_by_staff_id").references(() => staffUsers.id, {
      onDelete: "restrict",
    }),
    kind: timelineKind("kind").notNull(),
    summary: text("summary").notNull(),
    // Internal unless someone explicitly marks it safe to repeat to the client.
    clientSafe: boolean("client_safe").notNull().default(false),
    changes: jsonb("changes").$type<RecordChange[]>(),
    correctsEntryId: uuid("corrects_entry_id").references(
      (): AnyPgColumn => timelineEntries.id,
      { onDelete: "restrict" },
    ),
  },
  (t) => [
    index("timeline_entries_project_time_idx").on(t.projectId, t.occurredAt),
    // One correction per entry; to fix a correction, correct the correction.
    uniqueIndex("timeline_entries_one_correction").on(t.correctsEntryId),
    check(
      "timeline_entries_staff_recorder",
      sql`(${t.recordedByType} = 'staff') = (${t.recordedByStaffId} is not null)`,
    ),
    check("timeline_entries_summary_present", sql`length(trim(${t.summary})) > 0`),
  ],
);
