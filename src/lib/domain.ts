// Allowed values shared by the database schema, validation and screens.
// Keep this file free of server imports so the browser can use it.
export const STAFF_ROLES = ["admin", "pm", "am"] as const;
export const PROJECT_STAGES = [
  "onboarding",
  "production",
  "finalization",
  "assessment",
  "publishing",
  "published",
] as const;
export const PROJECT_STATES = ["active", "on_hold", "completed", "cancelled"] as const;

export const DELIVERABLE_TYPES = ["editorial_review", "cover", "manuscript", "other"] as const;
export const DELIVERABLE_STATUSES = [
  "not_started",
  "in_progress",
  "internal_review",
  "with_client",
  "changes_requested",
  "approved",
] as const;
export const WAITING_ON = ["team", "client", "nobody"] as const;
export const TIMELINE_KINDS = ["call", "email", "message", "note", "record_change"] as const;
/** The kinds a person can log. "record_change" is written by the system's own rules only. */
export const LOGGABLE_KINDS = ["call", "email", "message", "note"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];
export type ProjectStage = (typeof PROJECT_STAGES)[number];
export type ProjectState = (typeof PROJECT_STATES)[number];
export type DeliverableType = (typeof DELIVERABLE_TYPES)[number];
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];
export type WaitingOn = (typeof WAITING_ON)[number];
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export const DELIVERABLE_TYPE_LABELS: Record<DeliverableType, string> = {
  editorial_review: "Editorial review",
  cover: "Cover",
  manuscript: "Manuscript",
  other: "Other",
};

export const DELIVERABLE_STATUS_LABELS: Record<DeliverableStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  internal_review: "Internal review",
  with_client: "With client",
  changes_requested: "Changes requested",
  approved: "Approved",
};

export const WAITING_ON_LABELS: Record<WaitingOn, string> = {
  team: "Team",
  client: "Client",
  nobody: "Nobody",
};

export const TIMELINE_KIND_LABELS: Record<TimelineKind, string> = {
  call: "Call",
  email: "Email",
  message: "Message",
  note: "Note",
  record_change: "Record change",
};

export const ROLE_LABELS: Record<StaffRole, string> = {
  admin: "Admin",
  pm: "Project Manager",
  am: "Account Manager",
};

export const STAGE_LABELS: Record<ProjectStage, string> = {
  onboarding: "Onboarding",
  production: "Production",
  finalization: "Finalization",
  assessment: "Assessment",
  publishing: "Publishing",
  published: "Published",
};

export const STATE_LABELS: Record<ProjectState, string> = {
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const MIN_PASSWORD_LENGTH = 12;

export type StaffDto = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
};

export type ClientDto = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  preferredChannel: string | null;
  timeZone: string | null;
  updatedAt: string;
};

export type ProjectDto = {
  id: string;
  clientId: string;
  clientName: string;
  bookTitle: string;
  genre: string | null;
  package: string | null;
  pmId: string | null;
  pmName: string | null;
  amId: string | null;
  amName: string | null;
  stage: ProjectStage;
  state: ProjectState;
  updatedAt: string;
};

export type DeliverableDto = {
  id: string;
  projectId: string;
  type: DeliverableType;
  version: number;
  status: DeliverableStatus;
  waitingOn: WaitingOn;
  /** YYYY-MM-DD. Null means not confirmed. */
  dueDate: string | null;
  nextStep: string | null;
  /** Calculated when read, never stored. */
  overdue: boolean;
};

export type TimelineEntryDto = {
  id: string;
  occurredAt: string;
  recordedAt: string;
  recordedBy: string;
  kind: TimelineKind;
  summary: string;
  clientSafe: boolean;
  correctsEntryId: string | null;
  /** Set when a later entry corrects this one. */
  correctedById: string | null;
};

/** The answer to "where is this book, and what happens next?" */
export type ProjectStatusDto = {
  project: ProjectDto;
  deliverables: DeliverableDto[];
  /** Newest first. Only client-safe entries that have not been corrected. */
  recentClientSafeEntries: Pick<TimelineEntryDto, "id" | "occurredAt" | "kind" | "summary">[];
  lastUpdatedAt: string;
  /** The time zone used to decide what is overdue and to show times. */
  timeZone: string;
};
