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
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  AGENT_END_REASONS,
  AGENT_FLOWS,
  AGENT_MODES,
  AGENT_OUTCOMES,
  AGENT_VERIFICATIONS,
  DISCOVERY_KINDS,
  DISCOVERY_TOPICS,
  PROPOSAL_SOURCES,
  PROPOSAL_STATUSES,
  type ProposalPayload,
  type TranscriptLine,
} from "../lib/agent";
import { AI_DECISIONS, AUTOPILOT_MODES, type AutopilotMode } from "../lib/ai-autopilot";
import type { BookLine, PlanChange, PlanStep, PmInstruction } from "../lib/client-agent";
import type { FactKind, FactSource } from "../lib/client-facts";
import type { CheckPoint } from "../lib/file-checks";
import type { ErpLinkKind, ErpSynced } from "../lib/erp";
import { CALL_STATES } from "../lib/ai-calls";
import type { CallReport } from "../lib/call-review";
import { PLAN_CATEGORIES, PLAN_CODES, PURCHASE_STATUSES } from "../lib/catalog";
import { LEAD_EVENT_KINDS, LEAD_STATUSES } from "../lib/leads";
import { ACCESS_SCOPES, type AccessScope, type Capability } from "../lib/rbac";
import { REMINDER_KINDS } from "../lib/reminders";
import type { CommentDoc, DescriptionDoc } from "../lib/comment-doc";
import type { AuditCitation, CommentSource } from "../lib/comment-sources";
import { TASK_PRIORITIES, TASK_STAGES } from "../lib/task-board";
import {
  CHECKPOINTS,
  CONCERN_SEVERITIES,
  CONCERN_SOURCES,
  CONCERN_STATUSES,
  HEALTH_RATINGS,
} from "../lib/health";
import {
  BOOK_CATEGORIES,
  BOOK_FORMATS,
  BRIEF_STATUSES,
  BRIEF_TYPES,
  HANDOFF_STATUSES,
  MANUSCRIPT_STATUSES,
  PUBLISHING_PLATFORMS,
  TRIM_SIZES,
} from "../lib/intake";
import {
  CLIENT_WORK_TYPES,
  PROJECT_COLORS,
  PROJECT_ICONS,
  PROJECT_STAGES,
  PROJECT_STATES,
  STAFF_ROLES,
  TIMELINE_KINDS,
} from "../lib/domain";
import { DEPARTMENTS } from "../lib/roles";
import {
  CALL_DIRECTIONS,
  type CallDigest,
  type CallState,
  FILE_SOURCES,
  CALL_STAGES,
  CARD_ORIGINS,
  FOLLOW_UP_KINDS,
  FOLLOW_UP_STATES,
  JOB_KINDS,
  JOB_STATES,
} from "../lib/june";
import { KNOWLEDGE_AUDIENCES, KNOWLEDGE_STATES } from "../lib/knowledge";

export const staffRole = pgEnum("staff_role", STAFF_ROLES);
export const staffDepartment = pgEnum("department", DEPARTMENTS);

export const projectStage = pgEnum("project_stage", PROJECT_STAGES);

export const projectState = pgEnum("project_state", PROJECT_STATES);

export const projectIcon = pgEnum("project_icon", PROJECT_ICONS);
export const projectColor = pgEnum("project_color", PROJECT_COLORS);

export const clientWorkType = pgEnum("client_work_type", CLIENT_WORK_TYPES);

export const timelineKind = pgEnum("timeline_kind", TIMELINE_KINDS);

// "ai" is the CRM's AI assistant acting on its own, as the timeline says.
export const recorderType = pgEnum("recorder_type", ["staff", "system", "agent", "ai"]);

export const taskStage = pgEnum("task_stage", TASK_STAGES);
export const taskPriority = pgEnum("task_priority", TASK_PRIORITIES);

export const bookCategory = pgEnum("book_category", BOOK_CATEGORIES);
export const bookFormat = pgEnum("book_format", BOOK_FORMATS);
export const trimSize = pgEnum("trim_size", TRIM_SIZES);
export const publishingPlatform = pgEnum("publishing_platform", PUBLISHING_PLATFORMS);
export const briefType = pgEnum("brief_type", BRIEF_TYPES);
export const briefStatus = pgEnum("brief_status", BRIEF_STATUSES);
export const planCode = pgEnum("plan_code", PLAN_CODES);
export const planCategory = pgEnum("plan_category", PLAN_CATEGORIES);
export const purchaseStatus = pgEnum("purchase_status", PURCHASE_STATUSES);
export const manuscriptStatus = pgEnum("manuscript_status", MANUSCRIPT_STATUSES);
export const handoffStatus = pgEnum("handoff_status", HANDOFF_STATUSES);
export const healthRating = pgEnum("health_rating", HEALTH_RATINGS);
export const healthCheckpoint = pgEnum("health_checkpoint", CHECKPOINTS);
export const concernSeverity = pgEnum("concern_severity", CONCERN_SEVERITIES);
export const concernStatus = pgEnum("concern_status", CONCERN_STATUSES);
export const concernSource = pgEnum("concern_source", CONCERN_SOURCES);
export const agentFlow = pgEnum("agent_flow", AGENT_FLOWS);
export const agentMode = pgEnum("agent_mode", AGENT_MODES);
export const agentVerification = pgEnum("agent_verification", AGENT_VERIFICATIONS);
export const agentEndReason = pgEnum("agent_end_reason", AGENT_END_REASONS);
export const agentOutcome = pgEnum("agent_outcome", AGENT_OUTCOMES);
export const callDirection = pgEnum("call_direction", CALL_DIRECTIONS);
export const agentJobKind = pgEnum("agent_job_kind", JOB_KINDS);
export const followUpKind = pgEnum("follow_up_kind", FOLLOW_UP_KINDS);
export const followUpState = pgEnum("follow_up_state", FOLLOW_UP_STATES);
export const callStage = pgEnum("call_stage", CALL_STAGES);
export const cardOrigin = pgEnum("card_origin", CARD_ORIGINS);
export const knowledgeAudience = pgEnum("knowledge_audience", KNOWLEDGE_AUDIENCES);
export const knowledgeState = pgEnum("knowledge_state", KNOWLEDGE_STATES);
export const agentJobState = pgEnum("agent_job_state", JOB_STATES);
export const clientFileSource = pgEnum("client_file_source", FILE_SOURCES);
export const discoveryKind = pgEnum("discovery_kind", DISCOVERY_KINDS);
export const discoveryTopic = pgEnum("discovery_topic", DISCOVERY_TOPICS);
// "expired": withdrawn by the CRM itself, because the card it was about has moved on or it waited
// too long. Nobody decided it, so it has no decider.
export const proposalStatus = pgEnum("proposal_status", [...PROPOSAL_STATUSES, "expired"]);
export const proposalSource = pgEnum("proposal_source", PROPOSAL_SOURCES);
export const reminderKind = pgEnum("reminder_kind", REMINDER_KINDS);

/** One changed field, kept so an earlier value (such as a due date) is never lost. */
export type RecordChange = {
  entity: "project" | "task" | "plan" | "handoff" | "concern";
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
    role: staffRole("role").notNull().default("employee"),
    department: staffDepartment("department"),
    managedDepartments: staffDepartment("managed_departments")
      .array()
      .notNull()
      .default(sql`'{}'::department[]`),
    reportsToId: uuid("reports_to_id").references((): AnyPgColumn => staffUsers.id, {
      onDelete: "restrict",
    }),
    bypassIpAllowlist: boolean("bypass_ip_allowlist").notNull().default(false),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // Staff are deactivated, never deleted, so history keeps its author.
    isActive: boolean("is_active").notNull().default(true),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("staff_users_email_unique").on(sql`lower(${t.email})`),
    index("staff_users_reports_to_idx")
      .on(t.reportsToId)
      .where(sql`${t.reportsToId} is not null`),
    check("staff_users_not_own_head", sql`${t.reportsToId} <> ${t.id}`),
  ],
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

// Phase 1: Capability + Scope RBAC, Multi-Manager Org-Chart & Security Audit Tables
export const accessScope = pgEnum("access_scope", ACCESS_SCOPES);

export const roles = pgTable(
  "roles",
  {
    id: id(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isSystem: boolean("is_system").notNull().default(false),
    isSystemAdmin: boolean("is_system_admin").notNull().default(false),
    canBePm: boolean("can_be_pm").notNull().default(false),
    canBeAm: boolean("can_be_am").notNull().default(false),
    inProductionPool: boolean("in_production_pool").notNull().default(false),
    bypassIpAllowlist: boolean("bypass_ip_allowlist").notNull().default(false),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("roles_slug_unique").on(sql`lower(${t.slug})`),
    uniqueIndex("roles_name_unique").on(sql`lower(${t.name})`),
  ],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    capability: text("capability").$type<Capability>().notNull(),
    scope: accessScope("scope").$type<AccessScope>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.capability] }),
    index("role_permissions_capability_idx").on(t.capability),
  ],
);

export const staffUserRoles = pgTable(
  "staff_user_roles",
  {
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    isPrimary: boolean("is_primary").notNull().default(false),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.staffId, t.roleId] }),
    index("staff_user_roles_role_idx").on(t.roleId),
    uniqueIndex("staff_user_roles_one_primary")
      .on(t.staffId)
      .where(sql`${t.isPrimary} = true`),
  ],
);

export const staffSecondaryManagers = pgTable(
  "staff_secondary_managers",
  {
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    managerId: uuid("manager_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.staffId, t.managerId] }),
    index("staff_secondary_managers_mgr_idx").on(t.managerId),
    check("staff_secondary_not_self", sql`${t.staffId} <> ${t.managerId}`),
  ],
);

// Append-only via Postgres trigger.
export const securityAuditLogs = pgTable(
  "security_audit_logs",
  {
    id: id(),
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    event: text("event").notNull(),
    actorId: uuid("actor_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    targetType: text("target_type"),
    targetId: uuid("target_id"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    summary: text("summary").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("security_audit_logs_created_idx").on(t.createdAt),
    index("security_audit_logs_actor_idx").on(t.actorId, t.createdAt),
    index("security_audit_logs_target_idx").on(t.targetId, t.createdAt),
  ],
);


export const brands = pgTable(
  "brands",
  {
    id: id(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    domain: text("domain"),
    color: text("color"),
    // Linked via SQL constraint after mail_accounts is created.
    defaultMailAccountId: uuid("default_mail_account_id"),
    emailSignature: text("email_signature"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("brands_slug_unique").on(sql`lower(${t.slug})`)],
);

export const leadStatus = pgEnum("lead_status", LEAD_STATUSES);
export const leadEventKind = pgEnum("lead_event_kind", LEAD_EVENT_KINDS);

// A lead and a client are one record: a lead while open, and a client once it is
// marked closed (paid). The table keeps the name the rest of the schema links to.
export const clients = pgTable(
  "clients",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    preferredChannel: text("preferred_channel"),
    timeZone: text("time_zone"),
    // For the team. Never given to a voice agent.
    notes: text("notes"),
    ownerId: uuid("owner_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    status: leadStatus("status").notNull().default("open"),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "restrict" }),
    // Both empty on records that were already clients when leads were added.
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedById: uuid("closed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // Do not call: set while the voice agent must not call them. Who set it is one
    // of a staff member, or the call on which the client asked.
    doNotCallAt: timestamp("do_not_call_at", { withTimezone: true }),
    doNotCallById: uuid("do_not_call_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    doNotCallSessionId: uuid("do_not_call_session_id").references((): AnyPgColumn => agentSessions.id, {
      onDelete: "restrict",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("clients_email_unique").on(sql`lower(${t.email})`),
    index("clients_owner_idx").on(t.ownerId),
    check(
      "clients_open_not_closed",
      sql`${t.status} = 'closed' or (${t.closedAt} is null and ${t.closedById} is null)`,
    ),
    check(
      "clients_do_not_call_source",
      sql`case when ${t.doNotCallAt} is null then ${t.doNotCallById} is null and ${t.doNotCallSessionId} is null else (${t.doNotCallById} is null) <> (${t.doNotCallSessionId} is null) end`,
    ),
  ],
);

export const leadNotes = pgTable(
  "lead_notes",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    channel: text("channel").$type<"call" | "email" | "sms" | "whatsapp" | "note">().notNull().default("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("lead_notes_client_idx").on(t.clientId, t.createdAt),
    check("lead_notes_body_present", sql`length(trim(${t.body})) > 0`),
  ],
);

export type LeadFieldChange = {
  field: string;
  from: string | number | null;
  to: string | number | null;
};

// Append-only via Postgres trigger.
export const leadEvents = pgTable(
  "lead_events",
  {
    id: id(),
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    kind: leadEventKind("kind").notNull(),
    summary: text("summary").notNull(),
    changes: jsonb("changes").$type<LeadFieldChange[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lead_events_client_idx").on(t.clientId, t.sequence)],
);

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
    platforms: text("platforms"),
    inclusions: text("inclusions"),
    pmId: uuid("pm_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    amId: uuid("am_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    stage: projectStage("stage").notNull().default("onboarding"),
    state: projectState("state").notNull().default("active"),
    icon: projectIcon("icon").notNull().default("book"),
    color: projectColor("color").notNull().default("blue"),
    // Shown as the project lead. Set when the project is made, and never changed.
    createdById: uuid("created_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    // When the client hopes to have the book, in their terms. Not our end date.
    clientTargetDate: date("client_target_date", { mode: "string" }),
    clientTargetReason: text("client_target_reason"),
    description: text("description"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    // US cents.
    budgetCents: integer("budget_cents"),
    estimatedHours: numeric("estimated_hours", { precision: 7, scale: 2, mode: "number" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "restrict" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedById: uuid("archived_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [
    index("projects_client_idx").on(t.clientId),
    index("projects_pm_idx").on(t.pmId),
    index("projects_am_idx").on(t.amId),
    check("projects_dates_in_order", sql`${t.endDate} >= ${t.startDate}`),
    check("projects_budget_valid", sql`${t.budgetCents} >= 0`),
    check("projects_estimated_hours_valid", sql`${t.estimatedHours} >= 0`),
    check(
      "projects_archive_is_whole",
      sql`(${t.archivedAt} is null) = (${t.archivedById} is null)`,
    ),
  ],
);

/** Account managers beside the primary one, who is `projects.am_id`. */
export const projectAccountManagers = pgTable(
  "project_account_managers",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.staffId] }),
    index("project_account_managers_staff_idx").on(t.staffId),
  ],
);

// Task cards: internal work for staff, or client-facing work (when `client_type` is set).
// A card is cancelled, never deleted, so that the timeline entries about it still make sense.
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
    descriptionDoc: jsonb("description_doc").$type<DescriptionDoc>(),
    position: text("position"),
    // The card's owner.
    assigneeId: uuid("assignee_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    // Shown as the end date.
    dueDate: date("due_date", { mode: "string" }),
    stage: taskStage("stage").notNull().default("todo"),
    priority: taskPriority("priority").notNull(),
    estimatedHours: numeric("estimated_hours", { precision: 7, scale: 2, mode: "number" }).notNull(),
    startDate: date("start_date", { mode: "string" }),
    // On an internal card: the client-facing task it is part of.
    relatedTaskId: uuid("related_task_id").references((): AnyPgColumn => tasks.id, {
      onDelete: "restrict",
    }),
    // Set on a client-facing task: what kind of work the client is getting. The
    // fields below it are for those tasks only.
    clientType: clientWorkType("client_type"),
    clientNextStep: text("client_next_step"),
    waitingSince: date("waiting_since", { mode: "string" }),
    createdById: uuid("created_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // Set when a voice agent made the card on a call.
    agentSessionId: uuid("agent_session_id").references(() => agentSessions.id, {
      onDelete: "restrict",
    }),
    // Why the agent made it: only a client's own request comes back on a later call.
    agentOrigin: cardOrigin("agent_origin"),
    // The CRM's own chore, such as a reminder. It is never sent to the ERP.
    internal: boolean("internal").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedById: uuid("archived_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // The client brief a client work card draws on. The hash is of the answers now in the
    // description; the snapshot is what they said when the summary below was last written.
    briefHash: text("brief_hash"),
    briefSnapshot: jsonb("brief_snapshot").$type<Record<string, string>>(),
    briefSummary: jsonb("brief_summary").$type<{ summary: string[]; open: string[] }>(),
    briefSummaryHash: text("brief_summary_hash"),
    briefSyncedAt: timestamp("brief_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    index("tasks_assignee_stage_idx").on(t.assigneeId, t.stage),
    index("tasks_project_stage_pos_idx").on(t.projectId, t.stage, t.position),
    index("tasks_project_active_idx")
      .on(t.projectId, t.stage)
      .where(sql`${t.archivedAt} is null`),
    check("tasks_dates_in_order", sql`${t.dueDate} >= ${t.startDate}`),
    check("tasks_estimated_hours_positive", sql`${t.estimatedHours} > 0`),
    check(
      "tasks_archive_is_whole",
      sql`(${t.archivedAt} is null) = (${t.archivedById} is null)`,
    ),
    check(
      "tasks_client_fields_on_client_work_only",
      sql`${t.clientType} is not null or (${t.clientNextStep} is null and ${t.waitingSince} is null)`,
    ),
    check(
      "tasks_client_work_shape",
      sql`${t.clientType} is null or ${t.relatedTaskId} is null`,
    ),
  ],
);

export const taskChecklists = pgTable(
  "task_checklists",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    position: text("position").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedById: uuid("completed_by_id").references(() => staffUsers.id, {
      onDelete: "restrict",
    }),
    createdById: uuid("created_by_id").references(() => staffUsers.id, {
      onDelete: "restrict",
    }),
    ...timestamps,
  },
  (t) => [
    index("task_checklists_task_pos_idx").on(t.taskId, t.position),
    check("task_checklists_title_present", sql`length(trim(${t.title})) > 0`),
    check(
      "task_checklists_completion_whole",
      sql`(${t.completedAt} is null) = (${t.completedById} is null)`,
    ),
  ],
);

/** People working on a card besides its owner. */
export const taskMembers = pgTable(
  "task_members",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.staffId] }),
    index("task_members_staff_idx").on(t.staffId),
  ],
);

export const commentAuthorType = pgEnum("comment_author_type", ["staff", "ai", "erp"]);

/**
 * What staff (or the AI assistant) say on a card. Internal, and not history:
 * unlike the timeline, a comment can be deleted, so a mistake in one can be removed.
 */
export const comments = pgTable(
  "comments",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => comments.id, {
      onDelete: "cascade",
    }),
    authorType: commentAuthorType("author_type").notNull().default("staff"),
    authorId: uuid("author_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // Who wrote it in the ERP, when that person has no account here.
    externalAuthor: text("external_author"),
    body: jsonb("body").$type<CommentDoc>().notNull(),
    sources: jsonb("sources").$type<CommentSource[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("comments_task_idx").on(t.taskId),
    index("comments_parent_idx").on(t.parentId),
    check("comments_no_self_parent", sql`${t.parentId} <> ${t.id}`),
    check("comments_author_matches_type", sql`(${t.authorType} = 'staff') = (${t.authorId} is not null)`),
  ],
);

/** Who a comment calls on, until they set it aside. */
export const commentMentions = pgTable(
  "comment_mentions",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.commentId, t.staffId] }),
    index("comment_mentions_staff_idx").on(t.staffId),
  ],
);

/**
 * Files on a card, some of them with a comment. The files are on disk; these are
 * their records, which stay when a file is removed.
 */
export const attachments = pgTable(
  "attachments",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    commentId: uuid("comment_id").references(() => comments.id, { onDelete: "set null" }),
    // Empty for a file brought from the ERP, whose uploader has no account here, and for the client's own.
    uploadedById: uuid("uploaded_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    externalUploader: text("external_uploader"),
    // Set when this is the client's own file, put on the card for whoever works on it.
    clientFileId: uuid("client_file_id").references((): AnyPgColumn => clientFiles.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageName: text("storage_name").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedById: uuid("removed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    sentToClientAt: timestamp("sent_to_client_at", { withTimezone: true }),
    sentToClientById: uuid("sent_to_client_by_id").references(() => staffUsers.id, {
      onDelete: "restrict",
    }),
  },
  (t) => [
    index("attachments_task_idx").on(t.taskId),
    uniqueIndex("attachments_client_file_unique").on(t.taskId, t.clientFileId),
    check("attachments_size_positive", sql`${t.sizeBytes} > 0`),
    check("attachments_uploader_known", sql`${t.uploadedById} is not null or ${t.externalUploader} is not null`),
    check("attachments_removal_is_whole", sql`(${t.removedAt} is null) = (${t.removedById} is null)`),
    check(
      "attachments_sent_is_whole",
      sql`(${t.sentToClientAt} is null) = (${t.sentToClientById} is null)`,
    ),
  ],
);

/** What was found when finished work was checked before the PM sends it. For staff only. */
export const fileChecks = pgTable(
  "file_checks",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    // The newest file on the card at the time.
    attachmentId: uuid("attachment_id")
      .notNull()
      .references(() => attachments.id, { onDelete: "restrict" }),
    sha256: text("sha256").notNull(),
    // Of the form's answers and the changes asked for. The same file is checked again only when they change.
    askedHash: text("asked_hash").notNull(),
    points: jsonb("points").$type<CheckPoint[]>().notNull(),
    // Points a person said are wrong or do not matter: not raised again on this card.
    settled: jsonb("settled").$type<{ key: string; commentId: string }[]>().notNull().default([]),
    commentId: uuid("comment_id").references(() => comments.id, { onDelete: "set null" }),
    // Null until the AI has read it too. The checks without the AI are always done.
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewTries: integer("review_tries").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("file_checks_once").on(t.attachmentId, t.askedHash),
    index("file_checks_task_idx").on(t.taskId, t.createdAt),
  ],
);

/**
 * People brought onto a project by being given a card on it.
 * Someone limited to task work sees a project only if they are here.
 */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    addedById: uuid("added_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.staffId] }),
    index("project_members_staff_idx").on(t.staffId),
  ],
);

const projectRef = () =>
  uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "restrict" });

// The confirmed facts about the book: one place, even though several briefs ask.
// Title and genre stay on the project. No account logins or personal identity data.
export const bookDetails = pgTable("book_details", {
  projectId: projectRef().primaryKey(),
  subtitle: text("subtitle"),
  authorName: text("author_name"),
  contributors: text("contributors"),
  category: bookCategory("category"),
  description: text("description"),
  keywords: text("keywords").array(),
  publishingCategories: text("publishing_categories").array(),
  formats: bookFormat("formats").array(),
  platforms: publishingPlatform("platforms").array(),
  trimSizes: trimSize("trim_sizes").array(),
  trimSizeOther: text("trim_size_other"),
  isbnEbook: text("isbn_ebook"),
  isbnPaperback: text("isbn_paperback"),
  isbnHardcover: text("isbn_hardcover"),
  imprintName: text("imprint_name"),
  ebookPriceCents: integer("ebook_price_cents"),
  paperbackPriceCents: integer("paperback_price_cents"),
  hardcoverPriceCents: integer("hardcover_price_cents"),
  ownsPublishingRights: boolean("owns_publishing_rights"),
  ...timestamps,
});

// One of each brief per project: whether it was sent, and what came back.
export const briefs = pgTable(
  "briefs",
  {
    id: id(),
    projectId: projectRef(),
    type: briefType("type").notNull(),
    status: briefStatus("status").notNull().default("not_sent"),
    sentOn: date("sent_on", { mode: "string" }),
    submittedOn: date("submitted_on", { mode: "string" }),
    // Shape depends on the type. See src/server/brief-schemas.ts.
    answers: jsonb("answers").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [uniqueIndex("briefs_project_type_unique").on(t.projectId, t.type)],
);

// What a client submitted on a Google Form, as typed. Account logins and personal
// details are not here: they are in form_secrets, encrypted.
export const formResponses = pgTable(
  "form_responses",
  {
    id: id(),
    form: briefType("form").notNull(),
    // Google's own ID, so a submission is taken in once.
    responseId: text("response_id").notNull().unique(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
    email: text("email"),
    // Null while the CRM cannot tell which book it is about.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    answers: jsonb("answers").$type<{ question: string; values: string[] }[]>().notNull(),
    // Brief questions the answers could not be read into.
    unread: text("unread").array().notNull().default(sql`'{}'`),
    ...timestamps,
  },
  (t) => [index("form_responses_project_idx").on(t.projectId, t.submittedAt)],
);

export const formSecrets = pgTable("form_secrets", {
  formResponseId: uuid("form_response_id")
    .primaryKey()
    .references(() => formResponses.id, { onDelete: "cascade" }),
  // Which questions were answered. The answers themselves are only in `sealed`.
  questions: text("questions").array().notNull(),
  sealed: text("sealed").notNull(),
  ...timestamps,
});

// Each sales handoff submission, and the project it became. `held` says why one
// is waiting for a person instead.
export const handoffResponses = pgTable("handoff_responses", {
  id: id(),
  responseId: text("response_id").notNull().unique(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
  // Set only where Google vouches for the address.
  submittedBy: text("submitted_by"),
  answers: jsonb("answers").$type<{ question: string; values: string[] }[]>().notNull(),
  held: text("held"),
  projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
  ...timestamps,
});

// What a client bought. Terms are copied from the catalog at the time of sale,
// or entered as a custom service (plan_code null).
export const projectPlans = pgTable(
  "project_plans",
  {
    id: id(),
    projectId: projectRef(),
    planCode: planCode("plan_code"),
    name: text("name").notNull(),
    category: planCategory("category").notNull(),
    listPriceMinCents: integer("list_price_min_cents"),
    listPriceMaxCents: integer("list_price_max_cents"),
    // What this client actually agreed to pay. Null means not confirmed.
    agreedPriceCents: integer("agreed_price_cents"),
    inclusions: text("inclusions").array().notNull(),
    // Platforms named in the plan. Some plans give only a count.
    platforms: publishingPlatform("platforms").array(),
    platformCount: integer("platform_count"),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    // Set when this plan came at no charge with another purchase.
    includedWithId: uuid("included_with_id").references((): AnyPgColumn => projectPlans.id, {
      onDelete: "restrict",
    }),
    status: purchaseStatus("status").notNull().default("active"),
    ...timestamps,
  },
  (t) => [
    index("project_plans_project_idx").on(t.projectId),
    check("project_plans_price_valid", sql`${t.agreedPriceCents} >= 0`),
    check(
      "project_plans_catalog_or_custom",
      sql`(${t.planCode} is not null and ${t.listPriceMinCents} is not null and ${t.listPriceMaxCents} is not null) or (${t.planCode} is null and ${t.listPriceMinCents} is null and ${t.listPriceMaxCents} is null)`,
    ),
  ],
);

// How what a client agreed to differs from the plans on their project. No row: everything the
// plans list. The keys are in src/lib/agreed-services.ts, and every change is on the timeline.
export const agreedServices = pgTable("agreed_services", {
  projectId: projectRef().primaryKey(),
  removed: text("removed").array().notNull().default(sql`'{}'::text[]`),
  added: text("added").array().notNull().default(sql`'{}'::text[]`),
  // Why it was last changed, in the words of whoever changed it.
  reason: text("reason").notNull(),
  changedById: uuid("changed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
  ...timestamps,
});

// The SOP's handoff fields that have no other home. See src/lib/handoff.ts for all eleven.
// For the lists, null means "not asked" and an empty list means "none".
export const handoffs = pgTable("handoffs", {
  projectId: projectRef().primaryKey(),
  manuscriptStatus: manuscriptStatus("manuscript_status"),
  manuscriptWordCount: integer("manuscript_word_count"),
  manuscriptNotes: text("manuscript_notes"),
  clientExpectations: text("client_expectations"),
  promises: text("promises").array(),
  futureRequirements: text("future_requirements").array(),
  // The promises a PM has cleared a voice agent to repeat, worded as above.
  // Any change to the handoff clears them.
  spokenPromises: text("spoken_promises").array(),
  // When the PM last decided every promise. Any change to the handoff clears it.
  promisesReviewedAt: timestamp("promises_reviewed_at", { withTimezone: true }),
  // Where it came from.
  source: text("source").notNull().default("app"),
  submittedById: uuid("submitted_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  returnedReason: text("returned_reason"),
  // What the PM accepted with still to settle.
  openItems: text("open_items").array(),
  // Null means nobody has said. An empty list means "none", which is an answer.
  targetDate: date("target_date", { mode: "string" }),
  dateFlexibility: text("date_flexibility"),
  revisionTerms: text("revision_terms"),
  deliverablesPromised: text("deliverables_promised").array(),
  extrasGiven: text("extras_given"),
  addons: jsonb("addons").$type<{ name: string; interest: "hot" | "warm" }[] | null>(),
  paymentStatus: text("payment_status"),
  workMayStartUnpaid: boolean("work_may_start_unpaid"),
  contactDays: text("contact_days").array(),
  contactHours: text("contact_hours"),
  language: text("language"),
  // Internal only: never read to a voice agent or written into anything a client sees.
  riskFlags: text("risk_flags").array(),
  needsSignoff: boolean("needs_signoff"),
  signoffNote: text("signoff_note"),
  status: handoffStatus("status").notNull().default("draft"),
  confirmedById: uuid("confirmed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  ...timestamps,
});

// Something the client is unhappy or worried about. Staff only.
export const concerns = pgTable(
  "concerns",
  {
    id: id(),
    projectId: projectRef(),
    summary: text("summary").notNull(),
    severity: concernSeverity("severity").notNull(),
    status: concernStatus("status").notNull().default("open"),
    source: concernSource("source").notNull().default("staff"),
    // Null when a voice agent raised it.
    raisedById: uuid("raised_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // The call it was raised on.
    agentSessionId: uuid("agent_session_id").references((): AnyPgColumn => agentSessions.id, {
      onDelete: "restrict",
    }),
    // Who is dealing with it.
    ownerId: uuid("owner_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    resolution: text("resolution"),
    resolvedById: uuid("resolved_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("concerns_project_status_idx").on(t.projectId, t.status),
    check("concerns_summary_present", sql`length(trim(${t.summary})) > 0`),
    check("concerns_staff_raiser", sql`(${t.source} = 'staff') = (${t.raisedById} is not null)`),
    // Resolved means someone said how, and who.
    check(
      "concerns_resolution_matches_status",
      sql`(${t.status} = 'resolved') = (${t.resolvedAt} is not null and ${t.resolvedById} is not null and ${t.resolution} is not null)`,
    ),
  ],
);

// How satisfied the client was, as someone judged it. Append-only: a database
// trigger rejects update, delete and truncate. A change of mind is a new entry.
export const healthEvents = pgTable(
  "health_events",
  {
    id: id(),
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    projectId: projectRef(),
    rating: healthRating("rating").notNull(),
    reason: text("reason").notNull(),
    checkpoint: healthCheckpoint("checkpoint"),
    recordedById: uuid("recorded_by_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("health_events_project_idx").on(t.projectId, t.sequence),
    check("health_events_reason_present", sql`length(trim(${t.reason})) > 0`),
  ],
);

// One conversation with a voice agent, bound to one project when it starts. The
// token it works with is stored only as a hash. Sessions are never deleted,
// because the timeline points at them; their transcripts can be.
export const agentSessions = pgTable(
  "agent_sessions",
  {
    id: id(),
    flow: agentFlow("flow").notNull(),
    mode: agentMode("mode").notNull(),
    projectId: projectRef(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    // The voice platform's own name for the conversation.
    platformConversationId: text("platform_conversation_id"),
    // The staff member who started a simulated call. Null for a phone call.
    startedById: uuid("started_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    verification: agentVerification("verification").notNull().default("pending"),
    direction: callDirection("direction").notNull().default("outbound"),
    // The number that rang us, for an inbound call.
    callerNumber: text("caller_number"),
    // What has been covered so far on this call.
    callState: jsonb("call_state").$type<CallState>(),
    // Where the call is: each stage may use only its own tools.
    stage: callStage("stage").notNull().default("opening"),
    // Someone spoke with June: a call that dropped as it connected does not count as a call.
    connected: boolean("connected").notNull().default(false),
    // What the call amounted to, written after it, for the next call.
    digest: jsonb("digest").$type<CallDigest>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: agentEndReason("end_reason"),
    // Redacted before it is stored, and removed after 30 days.
    transcript: jsonb("transcript").$type<TranscriptLine[]>(),
    // The summary, digest and quality checks of a welcome call.
    report: jsonb("report").$type<CallReport>(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("agent_sessions_token_unique").on(t.tokenHash),
    uniqueIndex("agent_sessions_platform_unique").on(t.platformConversationId),
    index("agent_sessions_project_idx").on(t.projectId),
    index("agent_sessions_created_idx").on(t.createdAt),
    check("agent_sessions_end_complete", sql`(${t.endedAt} is null) = (${t.endReason} is null)`),
  ],
);

// The off switch for each kind of call. No row means off.
export const agentFlows = pgTable("agent_flows", {
  flow: agentFlow("flow").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  updatedById: uuid("updated_by_id")
    .notNull()
    .references(() => staffUsers.id, { onDelete: "restrict" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Every tool call an agent made, allowed or refused, and every change of a switch.
// Never holds what was said. Append-only (database trigger).
export const agentEvents = pgTable(
  "agent_events",
  {
    id: id(),
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    // Null when no session matched, or for a switch.
    sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "restrict" }),
    tool: text("tool").notNull(),
    outcome: agentOutcome("outcome").notNull(),
    // Our own words: why it was refused, or what changed.
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_events_session_idx").on(t.sessionId, t.sequence)],
);

// Work started on a call that takes longer than a caller should wait in silence.
export const agentJobs = pgTable(
  "agent_jobs",
  {
    id: id(),
    // Null for work the worker does ahead of any call.
    sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "restrict" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    kind: agentJobKind("kind").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    state: agentJobState("state").notNull().default("queued"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("agent_jobs_state_idx").on(t.state, t.createdAt),
    index("agent_jobs_session_idx").on(t.sessionId),
  ],
);

// Every file a client has sent us, wherever it came in, and what reading it found.
export const clientFiles = pgTable(
  "client_files",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    source: clientFileSource("source").notNull(),
    // The email, form response or version it came with.
    sourceRef: text("source_ref").notNull(),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes"),
    sha256: text("sha256"),
    // Kept by us, or still in Google Drive until it is first read.
    storageName: text("storage_name"),
    driveFileId: text("drive_file_id"),
    inspectedAt: timestamp("inspected_at", { withTimezone: true }),
    summary: jsonb("summary").$type<Record<string, unknown>>(),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    index("client_files_client_idx").on(t.clientId, t.receivedAt),
    uniqueIndex("client_files_source_unique").on(t.source, t.sourceRef, t.name),
    check("client_files_somewhere", sql`${t.storageName} is not null or ${t.driveFileId} is not null`),
  ],
);

// What a person wrote out for the voice agent to use on this book's calls. The
// raw notes it is drawn from stay inside.
export const callPreps = pgTable("call_preps", {
  projectId: projectRef().primaryKey(),
  // Lines of the purchased plans that may be said aloud to this client.
  packageLines: text("package_lines").array().notNull().default(sql`'{}'::text[]`),
  // Worries to raise gently, worded for the client to hear.
  concernLines: text("concern_lines").array().notNull().default(sql`'{}'::text[]`),
  // What the client hopes for, now or later, for the agent to ask about.
  expectationLines: text("expectation_lines").array().notNull().default(sql`'{}'::text[]`),
  tightDeadline: boolean("tight_deadline").notNull().default(false),
  updatedById: uuid("updated_by_id")
    .notNull()
    .references(() => staffUsers.id, { onDelete: "restrict" }),
  ...timestamps,
});

// What was learned about an author's goals, from sales or on a call.
export const discoveryNotes = pgTable(
  "discovery_notes",
  {
    id: id(),
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    projectId: projectRef(),
    kind: discoveryKind("kind").notNull(),
    topic: discoveryTopic("topic").notNull(),
    text: text("text").notNull(),
    // Exactly one of these: who wrote it down, or the call on which it was said.
    recordedById: uuid("recorded_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("discovery_notes_project_idx").on(t.projectId, t.sequence),
    check("discovery_notes_text_present", sql`length(trim(${t.text})) > 0`),
    check("discovery_notes_one_recorder", sql`(${t.recordedById} is null) <> (${t.sessionId} is null)`),
  ],
);

// Something an agent heard that changes the record. Nothing happens until a
// person approves it, and then it goes through the same service as their own edit.
export const agentProposals = pgTable(
  "agent_proposals",
  {
    id: id(),
    // A call's suggestion belongs to that call. One the CRM itself makes (a reminder
    // email to approve, say) belongs to none.
    source: proposalSource("source").notNull().default("call"),
    sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "restrict" }),
    projectId: projectRef(),
    payload: jsonb("payload").$type<ProposalPayload>().notNull(),
    // What the AI made of this suggestion when it read the call. A note for the person deciding.
    aiNote: text("ai_note"),
    status: proposalStatus("status").notNull().default("pending"),
    decidedById: uuid("decided_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    // Why a person rejected it, in their words. The project agent reads it.
    decisionReason: text("decision_reason"),
    // How it was first suggested, when a person changed it before approving.
    editedFrom: jsonb("edited_from").$type<ProposalPayload>(),
    ...timestamps,
  },
  (t) => [
    index("agent_proposals_status_idx").on(t.status, t.createdAt),
    index("agent_proposals_session_idx").on(t.sessionId),
    check(
      "agent_proposals_source_matches_session",
      sql`(${t.source} = 'call') = (${t.sessionId} is not null)`,
    ),
    check(
      "agent_proposals_decision_complete",
      sql`case ${t.status}::text when 'pending' then ${t.decidedById} is null and ${t.decidedAt} is null when 'expired' then ${t.decidedById} is null and ${t.decidedAt} is not null else ${t.decidedById} is not null and ${t.decidedAt} is not null end`,
    ),
  ],
);

/**
 * Every reminder the CRM has raised, so that none is raised twice. The key names the
 * thing and the stretch of waiting it is about, so waiting that starts over is new.
 */
export const reminders = pgTable(
  "reminders",
  {
    id: id(),
    dedupeKey: text("dedupe_key").notNull(),
    kind: reminderKind("kind").notNull(),
    /** 1 reminds the people looking after it. 2 escalates to the PM and AM. */
    level: integer("level").notNull(),
    projectId: projectRef(),
    cardId: uuid("card_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    proposalId: uuid("proposal_id").references(() => agentProposals.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reminders_dedupe_key_unique").on(t.dedupeKey),
    index("reminders_project_idx").on(t.projectId),
    check("reminders_level_known", sql`${t.level} in (1, 2)`),
  ],
);

/**
 * Every time the CRM asked an AI model something: what for, which model, how much it
 * used, and what came back. The input is kept only as a hash, so that the same facts
 * are not sent twice. An error means nothing was suggested.
 */
export const aiRuns = pgTable(
  "ai_runs",
  {
    id: id(),
    job: text("job").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    inputHash: text("input_hash").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    outputTokens: integer("output_tokens"),
    // What came back, after it was checked and screened. Null on an error.
    result: jsonb("result").$type<Record<string, unknown>>(),
    suggestions: integer("suggestions").notNull().default(0),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_runs_project_job_idx").on(t.projectId, t.job, t.createdAt)],
);

export const autopilotMode = pgEnum("autopilot_mode", AUTOPILOT_MODES);
export const aiDecision = pgEnum("ai_decision", AI_DECISIONS);

// The AI's master switch: one row. No row means off. The server must also allow it
// (AI_AUTONOMY), and the allowlists for email and calls still apply.
export const aiSettings = pgTable(
  "ai_settings",
  {
    id: boolean("id").primaryKey().default(true),
    enabled: boolean("enabled").notNull().default(false),
    updatedById: uuid("updated_by_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("ai_settings_one_row", sql`${t.id}`)],
);

// What the AI may do on its own, per kind of action. No row means the default.
export const aiPolicies = pgTable("ai_policies", {
  kind: text("kind").primaryKey(),
  mode: autopilotMode("mode").$type<AutopilotMode>().notNull(),
  updatedById: uuid("updated_by_id")
    .notNull()
    .references(() => staffUsers.id, { onDelete: "restrict" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Books the AI must leave completely alone: no reading, no action.
export const aiHandsOff = pgTable("ai_hands_off", {
  projectId: projectRef().primaryKey(),
  setById: uuid("set_by_id")
    .notNull()
    .references(() => staffUsers.id, { onDelete: "restrict" }),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One per client: what its project agent remembers. Facts stay in their own tables. */
export const clientAgentState = pgTable("client_agent_state", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id, { onDelete: "restrict" }),
  summary: text("summary").notNull().default(""),
  bookLines: jsonb("book_lines").$type<BookLine[]>().notNull().default([]),
  steps: jsonb("steps").$type<PlanStep[]>().notNull().default([]),
  waitingOn: jsonb("waiting_on").$type<string[]>().notNull().default([]),
  // Written by people in the chat. The agent reads these and never changes them.
  instructions: jsonb("instructions").$type<PmInstruction[]>().notNull().default([]),
  plannedAt: timestamp("planned_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * What the project agent knows about a client, each fact with the record it came from. One that
 * changed is ended and points to what took its place, so nothing is overwritten.
 */
export const clientFacts = pgTable(
  "client_facts",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    // Null: about the client, not one book.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    kind: text("kind").$type<FactKind>().notNull(),
    text: text("text").notNull(),
    sources: jsonb("sources").$type<FactSource[]>().notNull(),
    happenedOn: date("happened_on", { mode: "string" }),
    // Null: the agent.
    recordedById: uuid("recorded_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    confirmedById: uuid("confirmed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    replacedById: uuid("replaced_by_id").references((): AnyPgColumn => clientFacts.id, { onDelete: "restrict" }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Null on an ended fact: the agent, or the CRM when its source went.
    endedById: uuid("ended_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    endedReason: text("ended_reason"),
    ...timestamps,
  },
  (t) => [
    index("client_facts_client_idx").on(t.clientId, t.endedAt),
    check("client_facts_text_present", sql`length(trim(${t.text})) > 0`),
    check("client_facts_has_source", sql`jsonb_array_length(${t.sources}) > 0`),
    check("client_facts_confirmed_complete", sql`(${t.confirmedById} is null) = (${t.confirmedAt} is null)`),
    check("client_facts_replaced_is_ended", sql`${t.replacedById} is null or ${t.endedAt} is not null`),
  ],
);

/** What the project agent asks the PM, and what came of it. */
export const clientQuestions = pgTable(
  "client_questions",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    // Null: about the client, not one book.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    question: text("question").notNull(),
    why: text("why"),
    // Answers the PM can pick. They may always write their own.
    options: jsonb("options").$type<string[]>().notNull().default([]),
    // Null while it waits. "withdrawn" is the agent taking it back.
    outcome: text("outcome").$type<"answered" | "dismissed" | "withdrawn">(),
    answer: text("answer"),
    closedById: uuid("closed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("client_questions_client_idx").on(t.clientId, t.closedAt),
    check("client_questions_question_present", sql`length(trim(${t.question})) > 0`),
    check("client_questions_closed_complete", sql`(${t.outcome} is null) = (${t.closedAt} is null)`),
    check("client_questions_answer_matches", sql`(${t.outcome} is not distinct from 'answered') = (${t.answer} is not null)`),
  ],
);

/** Every change to a client's plan, by the agent (by null) or a person. */
export const clientPlanChanges = pgTable(
  "client_plan_changes",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    change: text("change").$type<PlanChange>().notNull(),
    what: text("what").notNull(),
    why: text("why"),
    byId: uuid("by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("client_plan_changes_client_idx").on(t.clientId, t.createdAt)],
);

/**
 * Everything the AI did on its own or was stopped from doing, and every change to its
 * switches. What was said is never kept here beyond a short summary. `undo` holds what
 * is needed to put the change back, for the kinds that can be undone.
 */
export const aiActions = pgTable(
  "ai_actions",
  {
    id: id(),
    // Null for a change to the switches.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    mode: autopilotMode("mode").$type<AutopilotMode>().notNull(),
    decision: aiDecision("decision").notNull(),
    summary: text("summary").notNull(),
    // Why it waited or was refused.
    reason: text("reason"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    undo: jsonb("undo").$type<Record<string, unknown>>(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneById: uuid("undone_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // The suggestion made when it was queued instead.
    proposalId: uuid("proposal_id").references(() => agentProposals.id, { onDelete: "restrict" }),
    // The same thing is never done twice: "reply:<emailId>", "followup:<rowId>"…
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ai_actions_idempotency_unique").on(t.idempotencyKey),
    index("ai_actions_created_idx").on(t.createdAt),
    index("ai_actions_project_idx").on(t.projectId, t.createdAt),
  ],
);

export const AI_HARNESS_STATUSES = [
  "running",
  "completed",
  "stopped_max_steps",
  "stopped_budget",
  "stopped_loop",
  "failed",
] as const;
export type AiHarnessStatus = (typeof AI_HARNESS_STATUSES)[number];

export const AI_HARNESS_STEP_KINDS = [
  "user",
  "model",
  "tool_call",
  "tool_result",
  "hook_blocked",
  "error",
] as const;
export type AiHarnessStepKind = (typeof AI_HARNESS_STEP_KINDS)[number];

export const aiHarnessStatus = pgEnum("ai_harness_status", AI_HARNESS_STATUSES);
export const aiHarnessStepKind = pgEnum("ai_harness_step_kind", AI_HARNESS_STEP_KINDS);

/** One bounded multi-turn execution of the custom AI harness, with token totals and final outcome. */
export const aiHarnessRuns = pgTable(
  "ai_harness_runs",
  {
    id: id(),
    agent: text("agent").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "restrict" }),
    actorStaffId: uuid("actor_staff_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    trigger: text("trigger").notNull(),
    triggerKey: text("trigger_key"),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    status: aiHarnessStatus("status").$type<AiHarnessStatus>().notNull().default("running"),
    stepsUsed: integer("steps_used").notNull().default(0),
    maxSteps: integer("max_steps").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    finalOutput: jsonb("final_output").$type<Record<string, unknown>>(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("ai_harness_runs_project_idx").on(t.projectId, t.startedAt),
    index("ai_harness_runs_client_idx").on(t.clientId, t.startedAt),
    index("ai_harness_runs_agent_idx").on(t.agent, t.startedAt),
  ],
);

/** Ordered trace of every user prompt, model turn (including rawParts/thoughtSignature), and tool call/result. */
export const aiHarnessSteps = pgTable(
  "ai_harness_steps",
  {
    id: id(),
    runId: uuid("run_id")
      .notNull()
      .references(() => aiHarnessRuns.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    kind: aiHarnessStepKind("kind").$type<AiHarnessStepKind>().notNull(),
    toolName: text("tool_name"),
    callId: text("call_id"),
    verdict: text("verdict"),
    latencyMs: integer("latency_ms"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_harness_steps_run_idx").on(t.runId, t.stepIndex)],
);

// What the AI thinks needs attention on a book, refreshed as things change. One per book.
export const scheduledCallState = pgEnum("scheduled_call_state", CALL_STATES);

/**
 * A call for June that is waiting to be placed. The AI queues it; the worker places it only inside
 * the call hours, to a number on the allowlist. Held means an admin decides. One live call per
 * book and kind at a time.
 */
export const scheduledCalls = pgTable(
  "scheduled_calls",
  {
    id: id(),
    projectId: projectRef(),
    flow: agentFlow("flow").notNull(),
    state: scheduledCallState("state").notNull().default("queued"),
    // When it may be placed, in the client's call hours.
    earliestAt: timestamp("earliest_at", { withTimezone: true }).notNull(),
    latestAt: timestamp("latest_at", { withTimezone: true }).notNull(),
    // Why it was queued, held or could not be placed.
    reason: text("reason"),
    // 1 for the first try, 2 for the retry after a voicemail.
    attempt: integer("attempt").notNull().default(1),
    // An admin who released a held call to be placed now.
    approvedById: uuid("approved_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    sessionId: uuid("session_id").references(() => agentSessions.id, { onDelete: "restrict" }),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("scheduled_calls_state_idx").on(t.state, t.earliestAt),
    uniqueIndex("scheduled_calls_one_live")
      .on(t.projectId, t.flow)
      .where(sql`${t.state} in ('queued', 'held', 'placed')`),
    check("scheduled_calls_window", sql`${t.latestAt} > ${t.earliestAt}`),
  ],
);

// Mail sent from and read from the company mailbox. What it says stays here, where
// a mistake can be removed; the timeline only notes that it went or came.
export const emailState = pgEnum("email_state", [
  // Outgoing.
  "sent",
  "failed",
  "bounced",
  // Incoming.
  "received",
  "unmatched",
  "bounce_notice",
]);

export const emails = pgTable(
  "emails",
  {
    id: id(),
    state: emailState("state").notNull(),
    // The other party: who it went to, or who it came from.
    address: text("address").notNull(),
    subject: text("subject").notNull(),
    // Empty for mail from strangers, and for mail carrying something never stored.
    body: text("body"),
    // Why the text was not kept, for staff to read it in the mailbox instead.
    heldBack: text("held_back"),
    messageId: text("message_id").notNull().unique(),
    inReplyTo: text("in_reply_to"),
    // Incoming only: whether the mail service could prove who sent it. Null: could not tell.
    senderVerified: boolean("sender_verified"),
    // An out-of-office or other reply that no person wrote.
    automatic: boolean("automatic").notNull().default(false),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    mailAccountId: uuid("mail_account_id").references(() => mailAccounts.id, { onDelete: "restrict" }),
    // Where reading got to in the mailbox.
    mailboxUid: integer("mailbox_uid"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [
    index("emails_project_idx").on(t.projectId, t.occurredAt),
    index("emails_client_idx").on(t.clientId, t.occurredAt),
    index("emails_address_idx").on(t.address),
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
    // The call on which a voice agent wrote this.
    agentSessionId: uuid("agent_session_id").references(() => agentSessions.id, {
      onDelete: "restrict",
    }),
    // The task card an entry is about.
    taskId: uuid("task_id").references((): AnyPgColumn => tasks.id, { onDelete: "restrict" }),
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
    index("timeline_entries_task_idx").on(t.taskId),
    // One correction per entry; to fix a correction, correct the correction.
    uniqueIndex("timeline_entries_one_correction").on(t.correctsEntryId),
    check(
      "timeline_entries_staff_recorder",
      sql`(${t.recordedByType} = 'staff') = (${t.recordedByStaffId} is not null)`,
    ),
    // Compared as text: a value added to the type cannot be named in the same migration.
    check(
      "timeline_entries_agent_session",
      sql`(${t.recordedByType}::text = 'agent') = (${t.agentSessionId} is not null)`,
    ),
    check("timeline_entries_summary_present", sql`length(trim(${t.summary})) > 0`),
  ],
);

// A plain explanation of one brief question, which June may give when a client asks what it
// means. A draft (written by the AI) is never heard on a call: only an admin's approval makes it
// something June can use. One for each question, for every book.
// What June and the AI may say about how the company works, in approved words. One
// approved answer per topic; drafts are never used. Client-safe entries also go to
// June's knowledge base in ElevenLabs.
export const knowledgeEntries = pgTable(
  "knowledge_entries",
  {
    id: id(),
    topic: text("topic").notNull(),
    audience: knowledgeAudience("audience").notNull().default("client_safe"),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    state: knowledgeState("state").notNull().default("draft"),
    draftedByAi: boolean("drafted_by_ai").notNull().default(false),
    approvedById: uuid("approved_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("knowledge_entries_topic_unique").on(t.topic),
    check(
      "knowledge_entries_approval_complete",
      sql`(${t.state} = 'approved') = (${t.approvedById} is not null and ${t.approvedAt} is not null)`,
    ),
  ],
);

export const briefQuestionHelp = pgTable(
  "brief_question_help",
  {
    id: id(),
    briefType: briefType("brief_type").notNull(),
    field: text("field").notNull(),
    text: text("text").notNull(),
    status: text("status").$type<"draft" | "approved">().notNull().default("draft"),
    draftedByAi: boolean("drafted_by_ai").notNull().default(false),
    approvedById: uuid("approved_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("brief_question_help_unique").on(t.briefType, t.field),
    check("brief_question_help_status", sql`${t.status} in ('draft', 'approved')`),
    check(
      "brief_question_help_approval_complete",
      sql`(${t.status} = 'approved') = (${t.approvedById} is not null and ${t.approvedAt} is not null)`,
    ),
  ],
);

// What June remembers about a client between calls. Every note was approved by a person, is
// kept for a year, and can be removed at any time. Never a password, date of birth, address,
// money, health or complaint (see src/lib/ai-memory.ts).
export const clientMemories = pgTable(
  "client_memories",
  {
    id: id(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    // The book and call it was noticed on.
    sourceProjectId: uuid("source_project_id").references(() => projects.id, { onDelete: "restrict" }),
    sourceSessionId: uuid("source_session_id").references(() => agentSessions.id, { onDelete: "restrict" }),
    note: text("note").notNull(),
    approvedById: uuid("approved_by_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedById: uuid("removed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [
    index("client_memories_client_idx").on(t.clientId, t.expiresAt),
    check(
      "client_memories_removal_complete",
      sql`(${t.removedAt} is null) = (${t.removedById} is null)`,
    ),
  ],
);

// Something the client asked June to email them, sent after the call through the same
// checks as every email the AI writes. One of each kind per call.
export const callFollowUps = pgTable(
  "call_follow_ups",
  {
    id: id(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => agentSessions.id, { onDelete: "restrict" }),
    projectId: projectRef(),
    kind: followUpKind("kind").notNull(),
    // What they asked for, in a sentence. Masked.
    detail: text("detail"),
    briefType: briefType("brief_type"),
    state: followUpState("state").notNull().default("waiting"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    emailId: uuid("email_id").references(() => emails.id, { onDelete: "restrict" }),
    proposalId: uuid("proposal_id").references(() => agentProposals.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("call_follow_ups_session_kind_unique").on(t.sessionId, t.kind),
    index("call_follow_ups_state_idx").on(t.state, t.createdAt),
  ],
);


export const savedGridViews = pgTable(
  "saved_grid_views",
  {
    id: id(),
    grid: text("grid").$type<"projects">().notNull(),
    name: text("name").notNull(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    isShared: boolean("is_shared").notNull().default(false),
    filters: jsonb("filters").$type<Record<string, unknown>>().notNull().default({}),
    columns: jsonb("columns").$type<string[]>(),
    ...timestamps,
  },
  (t) => [index("saved_grid_views_grid_owner_idx").on(t.grid, t.ownerId)],
);

// ============================================================================
// Phase 4: Multi-Mailbox, Real-Time Notifications & QA Chat
// ============================================================================

export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: id(),
    address: text("address").notNull(),
    displayName: text("display_name").notNull(),
    purpose: text("purpose")
      .$type<"brand_shared" | "pm_personal" | "sales_personal" | "support">()
      .notNull(),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "restrict" }),
    ownerStaffId: uuid("owner_staff_id").references(() => staffUsers.id, {
      onDelete: "restrict",
    }),
    provider: text("provider").$type<"gmail_imap" | "generic_imap">().notNull().default("gmail_imap"),
    imapHost: text("imap_host").notNull(),
    imapPort: integer("imap_port").notNull().default(993),
    smtpHost: text("smtp_host").notNull(),
    smtpPort: integer("smtp_port").notNull().default(465),
    smtpSecure: boolean("smtp_secure").notNull().default(true),
    trustedAuthHost: text("trusted_auth_host").notNull().default("mx.google.com"),
    credentialsSealed: text("credentials_sealed").notNull(),
    uidValidity: integer("uid_validity"),
    lastSyncedUid: integer("last_synced_uid"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    pausedUntil: timestamp("paused_until", { withTimezone: true }),
    canSend: boolean("can_send").notNull().default(true),
    canSync: boolean("can_sync").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("mail_accounts_address_unique").on(sql`lower(${t.address})`),
    uniqueIndex("mail_accounts_one_default")
      .on(t.isDefault)
      .where(sql`${t.isDefault} = true`),
  ],
);

export const NOTIFICATION_KINDS = [
  "mention",
  "task_assigned",
  "pm_handoff",
  "payment_approval",
  "ai_escalation",
  "ai_proposal",
  "mailbox_error",
  "erp_update",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const notificationKind = pgEnum("notification_kind", NOTIFICATION_KINDS);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => staffUsers.id, { onDelete: "set null" }),
    actorType: text("actor_type").$type<"staff" | "ai" | "system">().notNull().default("system"),
    kind: notificationKind("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href").notNull(),
    entityType: text("entity_type"),
    entityId: uuid("entity_id"),
    dedupeKey: text("dedupe_key"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notifications_recipient_unread_idx")
      .on(t.recipientId, t.createdAt)
      .where(sql`${t.readAt} is null`),
    index("notifications_recipient_created_idx").on(t.recipientId, t.createdAt),
    uniqueIndex("notifications_recipient_dedupe_unique")
      .on(t.recipientId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
  ],
);

export const aiHarnessThreads = pgTable(
  "ai_harness_threads",
  {
    id: id(),
    // Null: about all of its owner's clients. Only they can open it.
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "restrict" }),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("ai_harness_threads_scope_idx").on(t.clientId, t.projectId, t.updatedAt),
    index("ai_harness_threads_creator_idx").on(t.createdById, t.updatedAt),
    check("ai_harness_threads_book_has_client", sql`${t.clientId} is not null or ${t.projectId} is null`),
  ],
);

export const aiHarnessMessages = pgTable(
  "ai_harness_messages",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => aiHarnessThreads.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    citations: jsonb("citations").$type<AuditCitation[]>().notNull().default([]),
    toolSummary: jsonb("tool_summary")
      .$type<{ tool: string; label: string; ok: boolean; detail?: string; proposalId?: string; callId?: string; clientId?: string }[]>()
      .notNull()
      .default([]),
    harnessRunId: uuid("harness_run_id").references(() => aiHarnessRuns.id, {
      onDelete: "set null",
    }),
    authorId: uuid("author_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_harness_messages_thread_idx").on(t.threadId, t.createdAt)],
);

/**
 * Which record here is which record in the ERP, and the ERP's own version of
 * it when it was last read. Nothing is linked unless a person imported it.
 */
export const erpLinks = pgTable(
  "erp_links",
  {
    id: id(),
    kind: text("kind").$type<ErpLinkKind>().notNull(),
    localId: uuid("local_id").notNull(),
    erpId: integer("erp_id").notNull(),
    projectId: projectRef(),
    version: text("version"),
    // What the ERP held when last read, so that only what it changes later is applied.
    synced: jsonb("synced").$type<ErpSynced>(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("erp_links_erp_unique").on(t.kind, t.erpId),
    uniqueIndex("erp_links_local_unique").on(t.kind, t.localId),
    index("erp_links_project_idx").on(t.projectId),
  ],
);

/** How far the ERP's change log has been read. One row. */
export const erpState = pgTable("erp_state", {
  id: text("id").primaryKey(),
  cursor: integer("cursor"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  fullCheckAt: timestamp("full_check_at", { withTimezone: true }),
  error: text("error"),
  // Set while new ERP projects are brought in by themselves: those numbered above
  // it, under the name of whoever switched it on.
  newAfter: integer("new_after"),
  newById: uuid("new_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
  // Set while changes made here are sent to the ERP: cards added after it are created there.
  sendSince: timestamp("send_since", { withTimezone: true }),
  // Set while a round is running, so that two never write at once.
  busySince: timestamp("busy_since", { withTimezone: true }),
});
