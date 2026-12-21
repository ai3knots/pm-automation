// Allowed values shared by the database schema, validation and screens.
// Keep this file free of server imports so the browser can use it.
import type { ProposalAlert } from "./agent";
import type { BriefingDto } from "./ai-briefing";
import type { CommentDoc } from "./comment-doc";
import type { CommentSource } from "./comment-sources";
import type { ConcernAlert } from "./health";
import type { PackagePlanDto } from "./intake-types";
import type { LeadStatus } from "./leads";
import type { Department, StaffRole } from "./roles";
import type { TaskPriority, TaskStage } from "./task-board";

export { ROLE_LABELS, STAFF_ROLES, type StaffRole } from "./roles";

export const PROJECT_STAGES = [
  "onboarding",
  "production",
  "finalization",
  "assessment",
  "publishing",
  "published",
] as const;
export const PROJECT_STATES = ["active", "on_hold", "completed", "cancelled"] as const;

export const CLIENT_WORK_TYPES = [
  "editorial_review",
  "proofreading",
  "cover",
  "illustrations",
  "formatting",
  "manuscript",
  "publishing",
  "other",
] as const;
/** Where client work stands, as it is told. It follows from the task's stage and is never stored. */
export const CLIENT_STATUSES = [
  "not_started",
  "in_progress",
  "internal_review",
  "revising",
  "ready_to_send",
  "with_client",
  "approved",
  "published",
  "on_hold",
] as const;
export const WAITING_ON = ["team", "client", "nobody"] as const;
export const TIMELINE_KINDS = ["call", "email", "message", "note", "record_change"] as const;
/** The kinds a person can log. "record_change" is written by the system's own rules only. */
export const LOGGABLE_KINDS = ["call", "email", "message", "note"] as const;

export type ProjectStage = (typeof PROJECT_STAGES)[number];
export type ProjectState = (typeof PROJECT_STATES)[number];
export type ClientWorkType = (typeof CLIENT_WORK_TYPES)[number];
export type ClientStatus = (typeof CLIENT_STATUSES)[number];
export type WaitingOn = (typeof WAITING_ON)[number];
export type TimelineKind = (typeof TIMELINE_KINDS)[number];

export const CLIENT_WORK_TYPE_LABELS: Record<ClientWorkType, string> = {
  editorial_review: "Editorial review",
  proofreading: "Proofreading",
  cover: "Cover",
  illustrations: "Illustrations",
  formatting: "Formatting",
  manuscript: "Manuscript",
  publishing: "Publishing",
  other: "Other",
};

/** "Cover", "Illustrations: Chapter art", or for "other" just its name. */
export function workTitle(d: { type: ClientWorkType; name: string | null }) {
  const type = CLIENT_WORK_TYPE_LABELS[d.type];
  return !d.name ? type : d.type === "other" ? d.name : `${type}: ${d.name}`;
}

/** The same work as said to a client: "Cover design", not "Cover". */
export function spokenTitle(d: { type: ClientWorkType; name: string | null }) {
  const kind =
    d.type === "cover" ? "Cover design" : d.type === "other" ? "Other work" : CLIENT_WORK_TYPE_LABELS[d.type];
  return !d.name ? kind : d.type === "other" ? d.name : `${kind}: ${d.name}`;
}

export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  internal_review: "Internal review",
  revising: "Making your changes",
  ready_to_send: "Ready to send to you",
  with_client: "With client",
  approved: "Approved",
  published: "Published",
  on_hold: "On hold",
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

export const STAGE_LABELS: Record<ProjectStage, string> = {
  onboarding: "Onboarding",
  production: "Production",
  finalization: "Finalization",
  assessment: "Assessment",
  publishing: "Publishing",
  published: "Published",
};

export const STATE_LABELS: Record<ProjectState, string> = {
  active: "In progress",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** The pictures and colours a project can be told apart by. None is red, which means trouble. */
export const PROJECT_ICONS = [
  "book",
  "feather",
  "leaf",
  "compass",
  "heart",
  "star",
  "moon",
  "mountain",
  "globe",
  "sparkles",
  "school",
  "paw",
] as const;
export type ProjectIcon = (typeof PROJECT_ICONS)[number];

export const PROJECT_ICON_LABELS: Record<ProjectIcon, string> = {
  book: "Book",
  feather: "Feather",
  leaf: "Leaf",
  compass: "Compass",
  heart: "Heart",
  star: "Star",
  moon: "Moon",
  mountain: "Mountain",
  globe: "Globe",
  sparkles: "Sparkles",
  school: "School",
  paw: "Paw print",
};

export const PROJECT_COLORS = ["blue", "violet", "plum", "teal", "brown", "slate"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export const PROJECT_COLOR_LABELS: Record<ProjectColor, string> = {
  blue: "Blue",
  violet: "Violet",
  plum: "Plum",
  teal: "Teal",
  brown: "Brown",
  slate: "Slate",
};

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 30;

/** "Memoir, US launch" as separate tags: trimmed, and each one once whatever its capitals. */
export function parseTags(text: string) {
  const tags = text.split(",").map((tag) => tag.trim().replace(/\s+/g, " "));
  return uniqueTags(tags);
}

export function uniqueTags(tags: string[]) {
  const seen = new Map<string, string>();
  for (const tag of tags) {
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  }
  return [...seen.values()];
}

export const MIN_PASSWORD_LENGTH = 12;

export type StaffDto = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
};

/** An entry in the staff list. */
export type StaffRecordDto = StaffDto & {
  /** Recorded for employees and production members only. */
  department: Department | null;
  /** The head they report to. */
  reportsToId: string | null;
};

/** A lead while open; a client once closed (paid). One record either way. */
export type LeadDto = {
  /** Set while the voice agent must not call them. */
  doNotCall: boolean;
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  preferredChannel: string | null;
  timeZone: string | null;
  notes: string | null;
  ownerId: string | null;
  ownerName: string | null;
  status: LeadStatus;
  closedAt: string | null;
  closedByName: string | null;
  updatedAt: string;
};

export type LeadEventDto = { id: string; who: string; summary: string; at: string };

export type ProjectDto = {
  /** When the client hopes to have the book, and why. Not our end date. */
  clientTargetDate: string | null;
  clientTargetReason: string | null;
  id: string;
  clientId: string;
  clientName: string;
  bookTitle: string;
  genre: string | null;
  package: string | null;
  platforms: string | null;
  inclusions: string | null;
  pmId: string | null;
  pmName: string | null;
  /** The primary account manager: who agents introduce, and who approves free work. */
  amId: string | null;
  amName: string | null;
  /** Other account managers on the project, by name. */
  additionalAms: { id: string; name: string }[];
  stage: ProjectStage;
  state: ProjectState;
  icon: ProjectIcon;
  color: ProjectColor;
  /** Project lead: whoever created it. Null if that is not recorded. */
  createdById: string | null;
  createdByName: string | null;
  /** YYYY-MM-DD. Planning dates, not promises to the client. */
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  tags: string[];
  /** US cents. */
  budgetCents: number | null;
  estimatedHours: number | null;
  updatedAt: string;
};

/** The PM or one of the account managers. */
export function isOnAccountTeam(
  project: Pick<ProjectDto, "pmId" | "amId" | "additionalAms">,
  staffId: string,
) {
  return (
    project.pmId === staffId ||
    project.amId === staffId ||
    project.additionalAms.some((person) => person.id === staffId)
  );
}

/**
 * What project status says about the project itself. Status must stay safe to read
 * to a client, so budget, hours, description, tags and planning dates are not in it.
 */
export type StatusProjectDto = Pick<
  ProjectDto,
  | "id"
  | "clientId"
  | "clientName"
  | "bookTitle"
  | "genre"
  | "package"
  | "platforms"
  | "inclusions"
  | "pmId"
  | "pmName"
  | "amId"
  | "amName"
  | "stage"
  | "state"
  | "updatedAt"
>;

/** What may be told to the client. Project status uses only this. */
export type ClientSafeWorkDto = {
  id: string;
  projectId: string;
  type: ClientWorkType;
  /** Tells apart work of one type. Required for "other". */
  name: string | null;
  status: ClientStatus;
  waitingOn: WaitingOn;
  /** Who has the next move. Null if nobody, or no one is assigned. */
  ownerName: string | null;
  /** YYYY-MM-DD. Null means not recorded. */
  waitingSince: string | null;
  /** YYYY-MM-DD. Null means not confirmed. */
  dueDate: string | null;
  clientNextStep: string | null;
  /** Calculated when read, never stored. */
  overdue: boolean;
};

/** For signed-in staff only. */
export type ClientWorkDto = ClientSafeWorkDto & {
  ownerId: string | null;
  cancelled: boolean;
};

export type PersonRef = { id: string; name: string };

/** A task card. For signed-in staff on the project only: cards are internal. */
export type TaskDto = {
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  description: string | null;
  stage: TaskStage;
  priority: TaskPriority;
  estimatedHours: number;
  startDate: string | null;
  /** The card's end date. */
  dueDate: string | null;
  ownerId: string;
  ownerName: string;
  /** By name. The owner is not repeated here. */
  members: PersonRef[];
  /** A piece of client work this goes towards. The card changes nothing about it. */
  relatedTaskId: string | null;
  /** Set when the card itself is client work. */
  client: ClientCardDto | null;
  /** "Waiting for the cover form": sales sent a form this card depends on and it has not come back. Never blocks. */
  formWait: string | null;
  /** On client work that carries its brief: which form it is kept up to date from, and when it last was. */
  briefFrom?: { label: string; syncedAt: string } | null;
  /** Null for cards a voice agent made, and ones from before this was recorded. */
  createdByName: string | null;
  /** Made by a voice agent on a call, so it may carry what the client said. */
  fromCall: boolean;
  createdAt: string;
  overdue: boolean;
};

/**
 * What a client-facing card carries. Nothing internal is exposed to clients.
 */
export type ClientCardDto = {
  type: ClientWorkType;
  /** What the client is told next. Account management only. */
  told: { nextStep: string | null } | null;
};

/** What this person may choose from when writing a card on one project. */
export type CardOptionsDto = {
  canCreate: boolean;
  /** Who may own a card they make or edit. */
  owners: PersonRef[];
  /** Whom they may add to a card they own. */
  members: PersonRef[];
  /** Client work a card may be part of. */
  clientTasks: { id: string; title: string }[];
  canAddClientWork: boolean;
};

/**
 * A project as someone limited to task work sees it. Built field by field: never
 * the budget, prices, the client's contact details, concerns, health, briefs, the
 * handoff or the timeline.
 */
export type TaskProjectDto = {
  id: string;
  bookTitle: string;
  icon: ProjectIcon;
  color: ProjectColor;
  description: string | null;
  tags: string[];
  startDate: string | null;
  endDate: string | null;
  estimatedHours: number | null;
  stage: ProjectStage;
  state: ProjectState;
  pmName: string | null;
  /** The primary account manager first. */
  amNames: string[];
  clientWork: CardWorkDto[];
};

/** Client work as someone not working on it sees it: what, how far, and when it is due. */
export type CardWorkDto = {
  id: string;
  title: string;
  status: ClientStatus;
  dueDate: string | null;
  overdue: boolean;
  cancelled: boolean;
};

export type TaskBoardDto = {
  project: TaskProjectDto;
  tasks: TaskDto[];
  /** Everyone who owns or is on one of these cards, with their departments, for filtering. */
  people: (PersonRef & { departments: Department[] })[];
  options: CardOptionsDto;
};

/** Something recorded about a card. */
export type ActivityDto = { id: string; at: string; who: string; summary: string };

export type CommentDto = {
  id: string;
  /** Top-level thread comment this replies to, or null for a top-level comment. */
  parentId: string | null;
  at: string;
  editedAt: string | null;
  authorType: "staff" | "ai";
  authorId: string;
  authorName: string;
  body: CommentDoc;
  sources: CommentSource[];
  /** True when a parent comment was deleted while replies remain under it. */
  deleted: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export type ProjectEmailDto = {
  id: string;
  projectId: string;
  direction: "from_client" | "to_client";
  subject: string;
  body: string;
  address: string;
  occurredAt: string;
  verified: boolean | null;
  automatic: boolean;
};

export type AttachmentDto = {
  id: string;
  /** The comment it was added with, if any. */
  commentId: string | null;
  name: string;
  /** Its extension, such as PDF. */
  kind: string;
  sizeBytes: number;
  at: string;
  uploadedBy: string;
  canRemove: boolean;
  /** Set when an account manager marked this card file as sent to the client. */
  sentToClientAt: string | null;
  canMarkSent: boolean;
};

/** Someone called on me in a comment. */
export type MentionDto = {
  commentId: string;
  taskId: string;
  projectId: string;
  taskTitle: string;
  bookTitle: string;
  authorName: string;
  /** The day it was written, in the business time zone. */
  day: string;
  excerpt: string;
};

export type CardPageDto = {
  task: TaskDto;
  project: { id: string; bookTitle: string };
  /** The client work this card is part of, as it really stands. */
  partOf: CardWorkDto | null;
  /** Newest first. */
  activity: ActivityDto[];
  /** Oldest first. */
  comments: CommentDto[];
  /** Every file on the card, those added with comments too. Oldest first. */
  attachments: AttachmentDto[];
  /** Who else may read this card, and so may be mentioned on it. */
  mentionable: PersonRef[];
  options: CardOptionsDto;
  timeZone: string;
};

/** A project whose board someone limited to task work is on. */
export type MyBoardDto = {
  id: string;
  bookTitle: string;
  icon: ProjectIcon;
  color: ProjectColor;
  state: ProjectState;
  openCards: number;
};

export type WorkProjectDto = {
  project: ProjectDto;
  bottleneck: ClientWorkDto | null;
  otherBlockers: number;
  openTasks: number;
};

/** Something that is overdue or due today. */
export type AttentionItem = {
  kind: "task" | "client";
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  /** Who has the next move. */
  who: string | null;
  dueDate: string;
  overdue: boolean;
  /** For a task: whether this person may mark it completed. */
  canFinish: boolean;
};

export type MyTaskDto = TaskDto & { canFinish: boolean };

export type MyWorkDto = {
  /** Open major concerns on my books, or given to me. */
  concerns: ConcernAlert[];
  /** My books with voice agent suggestions to check. */
  proposals: ProposalAlert[];
  /** My books the AI thinks need a look, most urgent first. */
  briefings: BriefingDto[];
  /** Overdue and due today, oldest first. */
  attention: AttentionItem[];
  /** Most urgent first. */
  projects: WorkProjectDto[];
  /** Unfinished cards I own or am a member of, most urgent first. */
  tasks: MyTaskDto[];
  /** For someone limited to task work: the projects they are on. */
  boards: MyBoardDto[];
  /** Comments that call on me and that I have not set aside, newest first. */
  mentions: MentionDto[];
  today: string;
};

export type TimelineEntryDto = {
  id: string;
  occurredAt: string;
  recordedAt: string;
  recordedBy: string;
  kind: TimelineKind;
  summary: string;
  clientSafe: boolean;
  /** The task card this is about, if it is about one. */
  taskId: string | null;
  correctsEntryId: string | null;
  /** Set when a later entry corrects this one. */
  correctedById: string | null;
};

/** The answer to "where is this book, and what happens next?" */
export type ProjectStatusDto = {
  project: StatusProjectDto;
  clientWork: ClientSafeWorkDto[];
  /**
   * Current purchases. When there are any, they are the package, and the
   * hand-entered package fields on `project` are left empty.
   */
  plans: PackagePlanDto[];
  /** The most urgent thing someone is waiting on. */
  bottleneck: ClientSafeWorkDto | null;
  /** Newest first. Only client-safe entries that have not been corrected. */
  recentClientSafeEntries: Pick<TimelineEntryDto, "id" | "occurredAt" | "kind" | "summary">[];
  lastUpdatedAt: string;
  /** The time zone used to decide what is overdue and to show times. */
  timeZone: string;
};
