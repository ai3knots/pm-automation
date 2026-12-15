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
import { CALL_STATES } from "../lib/ai-calls";
import type { CallReport } from "../lib/call-review";
import { PLAN_CATEGORIES, PLAN_CODES, PURCHASE_STATUSES } from "../lib/catalog";
import { LEAD_EVENT_KINDS, LEAD_STATUSES } from "../lib/leads";
import { REMINDER_KINDS } from "../lib/reminders";
import type { CommentDoc } from "../lib/comment-doc";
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
  COMPLIMENTARY_KINDS,
  type CoverChecks,
  DECISION_CHANNELS,
  REVIEW_KINDS,
  REVISION_PATHS,
  REVISION_POLICIES,
  STAFF_ROLES,
  REVISION_ITEM_STATUSES,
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

export const revisionItemStatus = pgEnum("task_status", REVISION_ITEM_STATUSES);
export const taskStage = pgEnum("task_stage", TASK_STAGES);
export const taskPriority = pgEnum("task_priority", TASK_PRIORITIES);

export const revisionPolicy = pgEnum("revision_policy", REVISION_POLICIES);
export const reviewKind = pgEnum("review_kind", REVIEW_KINDS);
export const decisionChannel = pgEnum("decision_channel", DECISION_CHANNELS);
export const revisionPath = pgEnum("revision_path", REVISION_PATHS);
export const complimentaryKind = pgEnum("complimentary_kind", COMPLIMENTARY_KINDS);

/** What a client decision replaced, so that withdrawing it can put things back. */
export type BeforeDecision = {
  waitingSince: string | null;
  dueDate: string | null;
  clientNextStep: string | null;
};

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
export const proposalStatus = pgEnum("proposal_status", PROPOSAL_STATUSES);
export const proposalSource = pgEnum("proposal_source", PROPOSAL_SOURCES);
export const reminderKind = pgEnum("reminder_kind", REMINDER_KINDS);

/** One changed field, kept so an earlier value (such as a due date) is never lost. */
export type RecordChange = {
  entity:
    | "project"
    | "version"
    | "revision"
    | "task"
    | "plan"
    | "handoff"
    | "concern";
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
    // Employees and production members only. A head's departments follow from the role.
    department: staffDepartment("department"),
    reportsToId: uuid("reports_to_id").references((): AnyPgColumn => staffUsers.id, {
      onDelete: "restrict",
    }),
    // Staff are deactivated, never deleted, so history keeps its author.
    isActive: boolean("is_active").notNull().default(true),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("staff_users_email_unique").on(sql`lower(${t.email})`),
    check(
      "staff_users_department_matches_role",
      sql`(${t.department} is not null) = (${t.role} in ('employee', 'production_member'))`,
    ),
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

// What happened to a lead. Names fields, never repeats what is in them.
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
    // Package inclusions. Null means not confirmed.
    revisionPolicy: revisionPolicy("revision_policy"),
    revisionRounds: integer("revision_rounds"),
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
    ...timestamps,
  },
  (t) => [
    index("projects_client_idx").on(t.clientId),
    index("projects_pm_idx").on(t.pmId),
    index("projects_am_idx").on(t.amId),
    check("projects_revision_rounds_valid", sql`${t.revisionRounds} >= 0`),
    check("projects_dates_in_order", sql`${t.endDate} >= ${t.startDate}`),
    check("projects_budget_valid", sql`${t.budgetCents} >= 0`),
    check("projects_estimated_hours_valid", sql`${t.estimatedHours} >= 0`),
    // A number of rounds goes with "limited", and only with it.
    check(
      "projects_revision_rounds_match_policy",
      sql`(${t.revisionPolicy} is not distinct from 'limited') = (${t.revisionRounds} is not null)`,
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

// One record per version of a client-facing task. `tasks.version` is the current number.
export const taskVersions = pgTable(
  "task_versions",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references((): AnyPgColumn => tasks.id, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    // Staff only.
    note: text("note"),
    fileUrl: text("file_url"),
    // Null for versions that existed before history was kept.
    createdById: uuid("created_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("task_versions_number_unique").on(t.taskId, t.number),
    check("task_versions_number_positive", sql`${t.number} >= 1`),
  ],
);

// What happened to each version, from submission to the client's answer. Append-only:
// a database trigger rejects update, delete and truncate. A mistake is followed by
// another event.
export const versionEvents = pgTable(
  "version_events",
  {
    id: id(),
    // Gives a definite order, even for events written in one transaction.
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => taskVersions.id, { onDelete: "restrict" }),
    kind: reviewKind("kind").notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    comment: text("comment"),
    // Recorded when a cover is approved.
    checks: jsonb("checks").$type<CoverChecks>(),
    overrideReason: text("override_reason"),
    // For client decisions, which staff record: how and when the client said it.
    channel: decisionChannel("channel"),
    saidAt: timestamp("said_at", { withTimezone: true }),
    before: jsonb("before").$type<BeforeDecision>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("version_events_version_idx").on(t.versionId, t.sequence)],
);

// The changes asked for in one revision round (a client's change request).
export const revisionItems = pgTable(
  "revision_items",
  {
    id: id(),
    position: integer("position").generatedAlwaysAsIdentity(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => versionEvents.id, { onDelete: "restrict" }),
    description: text("description").notNull(),
    status: revisionItemStatus("status").notNull().default("open"),
    ...timestamps,
  },
  (t) => [index("revision_items_event_idx").on(t.eventId)],
);

// Work done at no charge, and who approved it (SOP slide 7). Append-only: an
// approval is taken back by a "withdrawn" entry that points to it.
export const complimentaryEvents = pgTable(
  "complimentary_events",
  {
    id: id(),
    sequence: integer("sequence").generatedAlwaysAsIdentity(),
    taskId: uuid("task_id")
      .notNull()
      .references((): AnyPgColumn => tasks.id, { onDelete: "restrict" }),
    // The revision round it covers, if it covers one.
    roundEventId: uuid("round_event_id").references(() => versionEvents.id, {
      onDelete: "restrict",
    }),
    kind: complimentaryKind("kind").notNull(),
    withdrawsId: uuid("withdraws_id").references((): AnyPgColumn => complimentaryEvents.id, {
      onDelete: "restrict",
    }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    // What was given free, or why the approval was withdrawn.
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("complimentary_events_task_idx").on(t.taskId),
    uniqueIndex("complimentary_events_one_withdrawal").on(t.withdrawsId),
  ],
);

// Task cards: internal work for staff, never part of project status. A card is
// cancelled, never deleted, so that the timeline entries about it still make sense.
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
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
    version: integer("version"),
    // The purchase that covers it, where there is more than one to choose from.
    planId: uuid("plan_id").references((): AnyPgColumn => projectPlans.id, {
      onDelete: "restrict",
    }),
    // For an editorial review: how the client chose to handle the revisions.
    revisionPath: revisionPath("revision_path"),
    waitingSince: date("waiting_since", { mode: "string" }),
    // The stage to go back to from On Hold or Cancelled.
    resumeStage: taskStage("resume_stage"),
    createdById: uuid("created_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
    // Set when a voice agent made the card on a call.
    agentSessionId: uuid("agent_session_id").references(() => agentSessions.id, {
      onDelete: "restrict",
    }),
    // Why the agent made it: only a client's own request comes back on a later call.
    agentOrigin: cardOrigin("agent_origin"),
    ...timestamps,
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    index("tasks_assignee_stage_idx").on(t.assigneeId, t.stage),
    check("tasks_dates_in_order", sql`${t.dueDate} >= ${t.startDate}`),
    check("tasks_estimated_hours_positive", sql`${t.estimatedHours} > 0`),
    check(
      "tasks_client_fields_on_client_work_only",
      sql`${t.clientType} is not null or (${t.clientNextStep} is null and ${t.version} is null and ${t.planId} is null and ${t.revisionPath} is null and ${t.waitingSince} is null and ${t.resumeStage} is null)`,
    ),
    check(
      "tasks_client_work_shape",
      sql`${t.clientType} is null or (${t.version} is not null and ${t.version} >= 1 and ${t.relatedTaskId} is null)`,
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

/**
 * Client work that comes after other client work on the same project. Advice only:
 * it shows what a card is waiting for and tells the PM when work can start, and
 * never stops anyone moving a card. Both ends are on one project; the service checks.
 */
export const taskDependencies = pgTable(
  "task_dependencies",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    dependsOnId: uuid("depends_on_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.dependsOnId] }),
    index("task_dependencies_after_idx").on(t.dependsOnId),
    check("task_dependencies_not_itself", sql`${t.taskId} <> ${t.dependsOnId}`),
  ],
);

/**
 * What staff say to each other on a card. Internal, and not history: unlike the
 * timeline, a comment can be deleted, so a mistake in one can be removed.
 */
export const comments = pgTable(
  "comments",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    body: jsonb("body").$type<CommentDoc>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("comments_task_idx").on(t.taskId)],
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
    uploadedById: uuid("uploaded_by_id")
      .notNull()
      .references(() => staffUsers.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageName: text("storage_name").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedById: uuid("removed_by_id").references(() => staffUsers.id, { onDelete: "restrict" }),
  },
  (t) => [
    index("attachments_task_idx").on(t.taskId),
    check("attachments_size_positive", sql`${t.sizeBytes} > 0`),
    check("attachments_removal_is_whole", sql`(${t.removedAt} is null) = (${t.removedById} is null)`),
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

// What a client bought. Terms are copied from the catalog at the time of sale.
export const projectPlans = pgTable(
  "project_plans",
  {
    id: id(),
    projectId: projectRef(),
    planCode: planCode("plan_code").notNull(),
    name: text("name").notNull(),
    category: planCategory("category").notNull(),
    listPriceMinCents: integer("list_price_min_cents").notNull(),
    listPriceMaxCents: integer("list_price_max_cents").notNull(),
    // What this client actually agreed to pay. Null means not confirmed.
    agreedPriceCents: integer("agreed_price_cents"),
    revisionPolicy: revisionPolicy("revision_policy"),
    revisionRounds: integer("revision_rounds"),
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
      "project_plans_revision_rounds_match_policy",
      sql`(${t.revisionPolicy} is not distinct from 'limited') = (${t.revisionRounds} is not null)`,
    ),
  ],
);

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
  welcomeCallAt: timestamp("welcome_call_at", { withTimezone: true }),
  // The promises a PM has cleared a voice agent to repeat, worded as above.
  // Any change to the handoff clears them.
  spokenPromises: text("spoken_promises").array(),
  // When the PM last decided every promise. Any change to the handoff clears it.
  promisesReviewedAt: timestamp("promises_reviewed_at", { withTimezone: true }),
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
      sql`(${t.status} <> 'pending') = (${t.decidedById} is not null and ${t.decidedAt} is not null)`,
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
    projectId: projectRef(),
    inputHash: text("input_hash").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens"),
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

// What the AI thinks needs attention on a book, refreshed as things change. One per book.
export const projectBriefings = pgTable("project_briefings", {
  projectId: projectRef().primaryKey(),
  summary: text("summary").notNull(),
  // on_track, watch or act_now.
  priority: text("priority").notNull(),
  risks: jsonb("risks").$type<{ kind: string; title: string; detail: string }[]>().notNull(),
  nextSteps: jsonb("next_steps")
    .$type<{ title: string; detail: string; who: string; urgency: string }[]>()
    .notNull(),
  inputHash: text("input_hash").notNull(),
  model: text("model").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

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
