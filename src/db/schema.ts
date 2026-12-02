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

export const staffRole = pgEnum("staff_role", ["admin", "pm", "am"]);

export const projectStage = pgEnum("project_stage", [
  "onboarding",
  "production",
  "finalization",
  "assessment",
  "publishing",
  "published",
]);

export const projectState = pgEnum("project_state", [
  "active",
  "on_hold",
  "completed",
  "cancelled",
]);

export const deliverableType = pgEnum("deliverable_type", [
  "editorial_review",
  "cover",
  "manuscript",
  "other",
]);

export const deliverableStatus = pgEnum("deliverable_status", [
  "not_started",
  "in_progress",
  "internal_review",
  "with_client",
  "changes_requested",
  "approved",
]);

export const waitingOn = pgEnum("waiting_on", ["team", "client", "nobody"]);

export const timelineKind = pgEnum("timeline_kind", [
  "call",
  "email",
  "message",
  "note",
  "record_change",
]);

export const recorderType = pgEnum("recorder_type", ["staff", "system"]);

/** One changed field, kept so an earlier value (such as a due date) is never lost. */
export type RecordChange = {
  entity: "project" | "deliverable";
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
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_users_email_unique").on(sql`lower(${t.email})`)],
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
    nextStep: text("next_step"),
    ...timestamps,
  },
  (t) => [
    index("deliverables_project_idx").on(t.projectId),
    check("deliverables_version_positive", sql`${t.version} >= 1`),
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
    check(
      "timeline_entries_staff_recorder",
      sql`(${t.recordedByType} = 'staff') = (${t.recordedByStaffId} is not null)`,
    ),
    check("timeline_entries_summary_present", sql`length(trim(${t.summary})) > 0`),
  ],
);
